/* Service worker：消息路由、元数据接口、下载历史查询、offscreen 生命周期 */

const OFFSCREEN_PATH = 'src/offscreen/offscreen.html';
let creating = null;

async function ensureOffscreen() {
  try {
    if (chrome.offscreen && chrome.offscreen.hasDocument && (await chrome.offscreen.hasDocument())) return;
  } catch (e) {
    /* ignore */
  }
  if (creating) return creating;
  creating = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['BLOBS'],
      justification: '在后台解码音频、生成 Blob 并交给下载管理器保存'
    })
    .catch((e) => {
      // 已存在时 createDocument 会报错，忽略
      if (!/single offscreen|already/i.test(String((e && e.message) || e))) throw e;
    })
    .finally(() => {
      creating = null;
    });
  return creating;
}

function rawSend(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(Object.assign({}, message, { __nc_target: 'offscreen' }), (resp) => {
      const err = chrome.runtime.lastError;
      if (err) resolve({ ok: false, error: err.message, __noReceiver: true });
      else resolve(resp || { ok: false, error: 'offscreen 无响应', __noReceiver: true });
    });
  });
}

async function toOffscreen(message) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const resp = await rawSend(message);
    if (!resp.__noReceiver) return resp;
    if (attempt === 2) return resp;
    await new Promise((r) => setTimeout(r, 200)); // 等 offscreen 文档完成脚本加载
    try {
      await ensureOffscreen();
    } catch (e) {
      /* ignore */
    }
  }
  return { ok: false, error: 'offscreen 未就绪' };
}

/** 一次性批量拉取歌曲元数据（歌名 / 歌手 / 时长） */
async function fetchSongDetails(ids) {
  const out = [];
  const uniq = Array.from(new Set(ids.filter(Boolean)));
  const CHUNK = 100;
  for (let i = 0; i < uniq.length; i += CHUNK) {
    const chunk = uniq.slice(i, i + CHUNK);
    const url =
      'https://music.163.com/api/song/detail/?ids=' +
      encodeURIComponent('[' + chunk.join(',') + ']') +
      '&id=' +
      chunk[0];
    try {
      const resp = await fetch(url, {
        credentials: 'include',
        headers: { Accept: 'application/json' }
      });
      const json = await resp.json();
      const songs = Array.isArray(json && json.songs) ? json.songs : [];
      for (const s of songs) {
        const album = s.album || {};
        out.push({
          id: String(s.id),
          name: s.name || '',
          artists: (s.artists || s.ar || []).map((a) => (typeof a === 'string' ? a : a && a.name)).filter(Boolean),
          alias: s.alias || s.alia || [],
          album: album.name || '',
          cover: album.picUrl || '',
          year: album.publishTime ? new Date(album.publishTime).getFullYear() : '',
          durationMs: Number(s.duration || s.dt || 0) || 0,
          no: s.no || 0,
          fee: typeof s.fee === 'number' ? s.fee : undefined
        });
      }
    } catch (e) {
      /* 单块失败不影响其它块 */
    }
  }
  return out;
}

/** 查询下载历史里是否已存在同名文件（浏览器下载模式下的“跳过已存在”） */
async function checkDownloaded(relPath) {
  const norm = (p) => String(p || '').replace(/\\/g, '/');
  const target = norm(relPath);
  const base = target.split('/').pop();
  try {
    const items = await chrome.downloads.search({ query: [base], limit: 200 });
    return items.some((it) => norm(it.filename).endsWith(target) && (it.exists || it.state === 'complete'));
  } catch (e) {
    return false;
  }
}

async function handle(msg) {
  if (!msg || !msg.type) return { ok: false, error: 'bad message' };
  switch (msg.type) {
    case 'NCM_FETCH_AUDIO': {
      await ensureOffscreen();
      return toOffscreen({ type: 'FETCH_AUDIO', urls: msg.urls, key: msg.key, meta: msg.meta });
    }
    case 'NCM_TAKE_BUFFER': {
      await ensureOffscreen();
      return toOffscreen({ type: 'TAKE_BUFFER', key: msg.key });
    }
    case 'NCM_SAVE_BLOB': {
      await ensureOffscreen();
      return toOffscreen({
        type: 'SAVE_BLOB',
        key: msg.key,
        filename: msg.filename,
        conflict: msg.conflict || 'overwrite'
      });
    }
    case 'NCM_DROP': {
      await ensureOffscreen();
      return toOffscreen({ type: 'DROP', key: msg.key });
    }
    case 'NCM_SONG_DETAIL': {
      const songs = await fetchSongDetails(msg.ids || []);
      return { ok: true, songs };
    }
    case 'NCM_CHECK_DOWNLOADED': {
      const exists = await checkDownloaded(msg.filename || '');
      return { ok: true, exists };
    }
    case 'NCM_OPEN_OPTIONS': {
      chrome.runtime.openOptionsPage();
      return { ok: true };
    }
    default:
      return { ok: false, error: 'unknown type: ' + msg.type };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.__nc_target === 'offscreen') return false; // 交给 offscreen 文档处理
  handle(msg)
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true;
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.storage.local.get('ncmConfig').then((got) => {
      if (!got || !got.ncmConfig) {
        chrome.storage.local.set({
          ncmConfig: {
            dirMode: 'browser',
            browserSubdir: 'NeteaseCatch',
            concurrency: 2,
            appendAlias: false,
            trackNumber: false,
            verifyDuration: true,
            durationTolerance: 3
          }
        });
      }
    });
  }
});
