/* MAIN world 注入：拦截播放器取流请求与媒体地址，向顶层页面广播
 * 目的：拿到「当前登录态下真实可播放」的音频地址（最高成功率、最高音质）
 */
(function () {
  if (window.__NCM_HOOK_INSTALLED__) return;
  window.__NCM_HOOK_INSTALLED__ = true;

  function send(kind, payload) {
    try {
      (window.top || window).postMessage({ __ncm_hook: true, kind, payload }, '*');
    } catch (e) {
      /* ignore */
    }
  }

  const PLAYER_URL_RE = /player\/url|song\/enhance\/player|\/api\/song\/enhance/i;
  const AUDIO_RE = /\.(mp3|m4a|flac|aac|wav)(\?|$)/i;

  function digest(json) {
    if (!json || typeof json !== 'object') return;
    const arr = Array.isArray(json.data) ? json.data : Array.isArray(json.songs) ? json.songs : null;
    if (!arr) return;
    for (const it of arr) {
      if (!it || !it.id) continue;
      if (it.url) {
        send('url', { id: String(it.id), url: String(it.url) });
      }
    }
  }

  // ---- fetch ----
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      const p = origFetch.apply(this, arguments);
      try {
        const u = typeof input === 'string' ? input : (input && input.url) || '';
        if (PLAYER_URL_RE.test(u)) {
          p.then((res) => {
            try {
              res
                .clone()
                .json()
                .then(digest)
                .catch(() => {});
            } catch (e) {
              /* ignore */
            }
          }).catch(() => {});
        }
      } catch (e) {
        /* ignore */
      }
      return p;
    };
  }

  // ---- XMLHttpRequest ----
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      this.__ncmUrl = url;
    } catch (e) {
      /* ignore */
    }
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    try {
      if (this.__ncmUrl && PLAYER_URL_RE.test(String(this.__ncmUrl))) {
        this.addEventListener('load', () => {
          try {
            digest(JSON.parse(this.responseText));
          } catch (e) {
            /* ignore */
          }
        });
      }
    } catch (e) {
      /* ignore */
    }
    return origSend.apply(this, arguments);
  };

  // ---- HTMLMediaElement.src ----
  try {
    const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    if (desc && desc.set) {
      Object.defineProperty(HTMLMediaElement.prototype, 'src', {
        configurable: true,
        enumerable: desc.enumerable,
        get: desc.get,
        set: function (value) {
          try {
            if (typeof value === 'string' && AUDIO_RE.test(value)) {
              send('media', { url: value });
            }
          } catch (e) {
            /* ignore */
          }
          return desc.set.call(this, value);
        }
      });
    }
  } catch (e) {
    /* ignore */
  }

  // ---- setAttribute('src') ----
  try {
    const origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      try {
        if (
          String(name).toLowerCase() === 'src' &&
          this instanceof HTMLMediaElement &&
          typeof value === 'string' &&
          AUDIO_RE.test(value)
        ) {
          send('media', { url: value });
        }
      } catch (e) {
        /* ignore */
      }
      return origSetAttr.apply(this, arguments);
    };
  } catch (e) {
    /* ignore */
  }

  // ---- 命令通道：内容脚本请求「页面上下文」代发同源请求（携带登录 Cookie） ----
  // 扩展自身发起的请求属于跨站，浏览器不会带上 SameSite=Lax 的 MUSIC_U，
  // 因此 VIP 曲目（fee=1）拿不到播放地址；这里改由页面自己请求。
  const PLAYER_API = '/api/song/enhance/player/url';
  const apiFetch = origFetch || window.fetch;

  async function fetchPlayerUrls(ids) {
    const items = [];
    const CHUNK = 40;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const q =
        PLAYER_API +
        '?id=' +
        encodeURIComponent(chunk[0]) +
        '&ids=' +
        encodeURIComponent('[' + chunk.join(',') + ']') +
        '&br=320000';
      try {
        const res = await apiFetch.call(window, q, {
          credentials: 'include',
          cache: 'no-store',
          headers: { Accept: 'application/json' }
        });
        const json = await res.json();
        const arr = Array.isArray(json && json.data) ? json.data : [];
        for (const it of arr) {
          if (!it || !it.id) continue;
          items.push({
            id: String(it.id),
            url: it.url || '',
            br: it.br || 0,
            code: it.code,
            type: it.type || '',
            freeTrial: !!it.freeTrialInfo
          });
        }
      } catch (e) {
        /* 单批失败不影响其它批次 */
      }
    }
    return items;
  }

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || d.__ncm_cmd !== true || d.cmd !== 'playerUrl') return;
    const ids = (d.ids || []).map(String).filter(Boolean);
    const reply = (items) => {
      try {
        (window.top || window).postMessage({ __ncm_reply: d.reqId, kind: 'playerUrl', items }, '*');
      } catch (e) {
        /* ignore */
      }
    };
    fetchPlayerUrls(ids).then(reply, () => reply([]));
  });
})();
