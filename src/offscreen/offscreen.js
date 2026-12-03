/* Offscreen 文档：负责跨域拉取音频（扩展 host 权限，不受 CORS 限制）、
 * 解析时长、生成 Blob 并调用下载管理器写盘。 */
(function () {
  const NCM = globalThis.NCM || {};
  const pool = new Map(); // key -> { buf, contentType, finalUrl, durationSec, size, ts }
  const POOL_TTL = 10 * 60 * 1000;

  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of pool) {
      if (now - v.ts > POOL_TTL) pool.delete(k);
    }
  }, 60 * 1000);

  function isAudioLike(buf, contentType) {
    if (!buf || buf.byteLength < 32 * 1024) return false;
    const u8 = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
    const id3 = u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33; // "ID3"
    const frame = u8[0] === 0xff && (u8[1] & 0xe0) === 0xe0; // MPEG sync
    if (contentType && /audio\/|octet-stream|mpeg|mp3/i.test(contentType)) return true;
    return id3 || frame;
  }

  async function doFetch(url, extra, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(
        url,
        Object.assign(
          { credentials: 'include', redirect: 'follow', cache: 'no-store', signal: ctrl.signal },
          extra || {}
        )
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchOne(url, timeoutMs) {
    // 首选带上页面 Referer（部分 CDN 会校验），失败再退回无 Referer
    let resp = null;
    try {
      resp = await doFetch(url, { referrer: 'https://music.163.com/', referrerPolicy: 'unsafe-url' }, timeoutMs);
    } catch (e) {
      resp = null;
    }
    if (!resp) {
      try {
        resp = await doFetch(url, {}, timeoutMs);
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e), finalUrl: url };
      }
    }
    try {
      if (!resp.ok) {
        return { ok: false, error: `HTTP ${resp.status}`, finalUrl: resp.url || url };
      }
      const contentType = resp.headers.get('content-type') || '';
      const buf = await resp.arrayBuffer();
      const finalUrl = resp.url || url;
      if (!isAudioLike(buf, contentType)) {
        return { ok: false, error: `非音频响应 (${contentType || 'unknown'}, ${buf.byteLength}B)`, finalUrl };
      }
      return { ok: true, buf, contentType, finalUrl };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e), finalUrl: url };
    }
  }

  async function fetchCover(url) {
    if (!url) return null;
    const u = url + (url.includes('?') ? '&' : '?') + 'param=500y500';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const resp = await fetch(u, { credentials: 'omit', signal: ctrl.signal });
      if (!resp.ok) return null;
      const buf = await resp.arrayBuffer();
      if (buf.byteLength < 1024 || buf.byteLength > 4 * 1024 * 1024) return null;
      const ct = resp.headers.get('content-type') || 'image/jpeg';
      return { bytes: new Uint8Array(buf), mime: /png/i.test(ct) ? 'image/png' : 'image/jpeg' };
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** 写入 ID3v2.3 标签（标题/艺术家/专辑/音轨/年份/时长/封面） */
  async function applyMeta(buf, meta) {
    if (!NCM.id3) return null;
    const cover = await fetchCover(meta.cover);
    return NCM.id3.compose(new Uint8Array(buf), meta, cover).buffer;
  }

  async function fetchAudio(urls, key, meta) {
    const tried = [];
    const hostOf = (u) => {
      try {
        return new URL(u).host;
      } catch (e) {
        return 'invalid-url';
      }
    };
    for (const raw of urls || []) {
      const url = String(raw || '').trim();
      if (!url) continue;
      const res = await fetchOne(url, 180000);
      if (!res.ok) {
        tried.push(`${hostOf(url)} → ${res.error}`);
        continue;
      }
      const durationSec = NCM.mp3 ? NCM.mp3.duration(res.buf) : 0;
      let finalBuf = res.buf;
      let tagged = false;
      if (meta) {
        try {
          const composed = await applyMeta(res.buf, meta);
          if (composed) {
            finalBuf = composed;
            tagged = true;
          }
        } catch (e) {
          /* 标签属于附加信息，写入失败不影响音频本身 */
        }
      }
      pool.set(key, { buf: finalBuf, durationSec, ts: Date.now() });
      return { ok: true, key, durationSec, tagged };
    }
    return { ok: false, error: tried.length ? tried.join('；') : '没有可用的音频地址' };
  }

  function waitForDownload(id, timeoutMs) {
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const listener = (delta) => {
        if (delta.id !== id || !delta.state) return;
        if (delta.state.current === 'complete') finish({ ok: true, downloadId: id });
        else if (delta.state.current === 'interrupted')
          finish({ ok: false, error: (delta.error && delta.error.current) || '下载被中断' });
      };
      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        chrome.downloads.onChanged.removeListener(listener);
        resolve(result);
      };
      chrome.downloads.onChanged.addListener(listener);
      timer = setTimeout(() => finish({ ok: false, error: '下载超时' }), timeoutMs);
      // 可能瞬间就完成了
      chrome.downloads.search({ id }, (items) => {
        const it = items && items[0];
        if (!it) return;
        if (it.state === 'complete') finish({ ok: true, downloadId: id });
        else if (it.state === 'interrupted' || it.error) finish({ ok: false, error: it.error || '下载被中断' });
      });
    });
  }

  async function saveBlob(key, filename, conflict) {
    const entry = pool.get(key);
    if (!entry) return { ok: false, error: '音频缓存已失效，请重新下载' };
    const blob = new Blob([entry.buf], { type: 'audio/mpeg' });
    const blobUrl = URL.createObjectURL(blob);
    try {
      const downloadId = await chrome.downloads.download({
        url: blobUrl,
        filename,
        conflictAction: conflict || 'overwrite',
        saveAs: false
      });
      const result = await waitForDownload(downloadId, 180000);
      if (result.ok) result.filename = filename;
      return result;
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    } finally {
      pool.delete(key);
      // 给下载器留足时间读取 blob 再释放
      setTimeout(() => URL.revokeObjectURL(blobUrl), 120000);
    }
  }

  /** chrome.runtime 消息走 JSON 序列化，ArrayBuffer 无法直传，统一转 base64 */
  function bufToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let out = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return btoa(out);
  }

  function takeBuffer(key) {
    const entry = pool.get(key);
    if (!entry) return { ok: false, error: '音频缓存已失效，请重新下载' };
    return { ok: true, base64: bufToBase64(entry.buf) };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.__nc_target !== 'offscreen') return false;
    (async () => {
      switch (msg.type) {
        case 'FETCH_AUDIO':
          return fetchAudio(msg.urls, msg.key, msg.meta);
        case 'TAKE_BUFFER':
          return takeBuffer(msg.key);
        case 'SAVE_BLOB':
          return saveBlob(msg.key, msg.filename, msg.conflict);
        case 'DROP':
          pool.delete(msg.key);
          return { ok: true };
        default:
          return { ok: false, error: 'unknown offscreen op: ' + msg.type };
      }
    })()
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  });
})();
