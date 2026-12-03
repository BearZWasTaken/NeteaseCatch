/* 页面信息抽取：从网易云网页（含 #g_iframe 子文档）解析歌曲 id 列表与歌单名 */
(function (root) {
  const G = (root.NCM = root.NCM || {});
  const P = (G.page = G.page || {});

  /** 从任意 URL（含 hash 路由）解析出页面上下文 */
  P.parseUrl = function (href) {
    let path = String(href || '');
    const hashAt = path.indexOf('#');
    if (hashAt >= 0) path = path.slice(hashAt + 1);
    if (!path.startsWith('/')) path = '/' + path.replace(/^\/+/, '');

    const qAt = path.indexOf('?');
    const pathname = qAt >= 0 ? path.slice(0, qAt) : path;
    const params = new URLSearchParams(qAt >= 0 ? path.slice(qAt + 1) : '');
    const id = params.get('id') || '';
    const ctx = { kind: 'unknown', id: /^\d+$/.test(id) ? id : '', pathname };

    if (/\/song\b/.test(pathname)) ctx.kind = 'song';
    else if (/\/(playlist|toplist|discover\/toplist)\b/.test(pathname)) ctx.kind = 'playlist';
    else if (/\/album\b/.test(pathname)) ctx.kind = 'album';
    else if (/\/artist\b/.test(pathname)) ctx.kind = 'artist';

    return ctx;
  };

  function textOf(el) {
    if (!el) return '';
    return (el.getAttribute && el.getAttribute('title')) || el.textContent || '';
  }

  /** 从歌单页文档中提取歌曲列表（尽量宽容） */
  P.readSongs = function (doc) {
    if (!doc) return [];

    // 1) 页面内嵌 JSON（最准）
    const holders = [doc.getElementById('song-list-pre-data'), doc.querySelector('textarea#song-list-pre-data')];
    for (const el of holders) {
      if (!el) continue;
      const raw = (el.value || el.textContent || '').trim();
      if (!raw) continue;
      try {
        const data = JSON.parse(raw);
        if (Array.isArray(data) && data.length) {
          const songs = data
            .map((it) => {
              const id = it && (it.id || it.songId);
              if (!id) return null;
              return {
                id: String(id),
                name: it.name || it.title || '',
                artists: (it.ar || it.artists || []).map((a) => (typeof a === 'string' ? a : a && a.name)).filter(Boolean),
                alias: it.alia || it.alias || [],
                album: (it.al && it.al.name) || (it.album && it.album.name) || '',
                durationMs: Number(it.dt || it.duration || 0) || 0
              };
            })
            .filter(Boolean);
          if (songs.length) return songs;
        }
      } catch (e) {
        /* 继续尝试其它路径 */
      }
    }

    // 2) window 上的初始数据
    try {
      const win = doc.defaultView;
      const init = win && (win.__INITIAL_DATA__ || win.__INITIAL_SSR_STATE__);
      const list = init && (init.tracks || (init.songs && init.songs.list) || init.songList);
      if (Array.isArray(list) && list.length) {
        return list
          .map((it) => {
            const id = it && (it.id || it.songId);
            if (!id) return null;
            return {
              id: String(id),
              name: it.name || '',
              artists: (it.ar || it.artists || []).map((a) => (typeof a === 'string' ? a : a && a.name)).filter(Boolean),
              alias: it.alia || it.alias || [],
              album: (it.al && it.al.name) || '',
              durationMs: Number(it.dt || it.duration || 0) || 0
            };
          })
          .filter(Boolean);
      }
    } catch (e) {
      /* ignore */
    }

    // 3) DOM 兜底：收集歌曲链接
    const seen = new Map();
    const anchors = doc.querySelectorAll('a[href*="/song?id="]');
    anchors.forEach((a) => {
      const m = /\/song\?id=(\d+)/.exec(a.getAttribute('href') || '');
      if (!m) return;
      const id = m[1];
      if (seen.has(id)) return;
      const name = textOf(a).trim();
      if (!name) return;
      // 歌手：同行内的艺人链接
      let artists = [];
      const row = a.closest('li, tr, .item');
      if (row) {
        const artistAnchors = row.querySelectorAll('a[href*="/artist?id="]');
        artists = Array.from(artistAnchors).map((x) => textOf(x).trim()).filter(Boolean);
      }
      let durationMs = 0;
      if (row) {
        const durEl = row.querySelector('.u-dur, .s-fc3, .time');
        if (durEl) durationMs = G.parseClock(durEl.textContent) * 1000;
      }
      seen.set(id, { id, name, artists, alias: [], album: '', durationMs });
    });
    return Array.from(seen.values());
  };

  /** 读取歌单名 */
  P.readPlaylistName = function (doc) {
    if (!doc) return '';
    const selectors = ['#m-playlist .f-heder h2', '.m-playlist .f-heder h2', 'h2.f-ff2', '.u-title'];
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      const t = (el && el.textContent || '').trim();
      if (t) return t;
    }
    const og = doc.querySelector('meta[property="og:title"]');
    if (og && og.content) return og.content.trim();
    const title = (doc.title || '').trim();
    if (title) return title.replace(/\s*-\s*歌单\s*-\s*网易云音乐.*$/, '').replace(/\s*-\s*网易云音乐.*$/, '').trim();
    return '';
  };

  /** 读取单曲页的歌曲信息（作为 API 失败时的兜底） */
  P.readSongPageInfo = function (doc) {
    if (!doc) return null;
    const nameEl =
      doc.querySelector('.m-lycifo .tit em') ||
      doc.querySelector('.m-lycifo em.f-ff2') ||
      doc.querySelector('h1.f-ff2');
    const name = (nameEl && nameEl.textContent || '').trim();
    const artistAnchors = doc.querySelectorAll('.m-lycifo .des a[href*="/artist?id="]');
    const artists = Array.from(artistAnchors).map((a) => (a.textContent || '').trim()).filter(Boolean);
    const durEl = doc.querySelector('.m-lycifo .u-dur');
    const durationMs = durEl ? G.parseClock(durEl.textContent) * 1000 : 0;
    if (!name && !artists.length && !durationMs) return null;
    return { name, artists, durationMs };
  };

  /** 读取播放条上正在播放的歌曲 id */
  P.readPlayingSongId = function (doc) {
    if (!doc) return '';
    const a = doc.querySelector('#g_player .words .name a, .m-playbar .words .name a, .m-playbar .words .name');
    const href = (a && a.getAttribute('href')) || '';
    const m = /song\?id=(\d+)/.exec(href);
    return m ? m[1] : '';
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
