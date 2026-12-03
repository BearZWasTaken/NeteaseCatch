/* 主内容脚本：页面识别 -> 抓取音频 -> 时长校验 -> 写入目录 / 浏览器下载 */
(function () {
  if (window.top !== window) return; // 只在顶层页面工作（内容在 #g_iframe 内，可直接跨帧读取）
  const G = globalThis.NCM;
  if (!G || !G.page || !G.ui) return;

  const state = {
    cfg: Object.assign({}, G.DEFAULT_CONFIG),
    ctx: { kind: 'unknown', id: '', name: '' },
    songs: [],
    tasks: [],
    running: false,
    urlCache: new Map(),
    playerUrls: new Map(),
    mediaUrl: '',
    rootHandle: null,
    lastUrl: '',
    lastPlayingId: ''
  };

  /* ---------------- 基础通信 ---------------- */
  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (resp) => {
          const err = chrome.runtime.lastError;
          if (err) resolve({ ok: false, error: err.message });
          else resolve(resp || { ok: false, error: '后台无响应' });
        });
      } catch (e) {
        resolve({ ok: false, error: String((e && e.message) || e) });
      }
    });
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  /* ---------------- 页面上下文 ---------------- */
  function findFrame() {
    return (
      document.querySelector('#g_iframe') ||
      document.querySelector('iframe#contentFrame') ||
      document.querySelector('iframe[name="contentFrame"]') ||
      document.querySelector('iframe')
    );
  }

  function frameDoc() {
    const f = findFrame();
    if (f) {
      try {
        if (f.contentDocument && f.contentDocument.body) return f.contentDocument;
      } catch (e) {
        /* ignore */
      }
    }
    return document;
  }

  function effectiveUrl() {
    const hash = location.hash || '';
    if (/id=\d+/.test(hash)) return 'https://music.163.com/' + hash.replace(/^#/, '');
    const f = findFrame();
    if (f) {
      try {
        const u = f.contentWindow.location.href;
        if (u && u !== 'about:blank') return u;
      } catch (e) {
        /* ignore */
      }
    }
    return location.href;
  }

  async function enrich(stubs) {
    if (!stubs.length) return [];
    const ids = stubs.map((s) => String(s.id));
    const res = await send({ type: 'NCM_SONG_DETAIL', ids });
    const map = new Map();
    if (res && res.ok && Array.isArray(res.songs)) {
      for (const s of res.songs) map.set(String(s.id), s);
    }
    return stubs.map((stub) => {
      const m = map.get(String(stub.id)) || {};
      return {
        id: String(stub.id),
        name: m.name || stub.name || '歌曲 ' + stub.id,
        artists: m.artists && m.artists.length ? m.artists : stub.artists || [],
        alias: m.alias || stub.alias || [],
        album: m.album || stub.album || '',
        cover: m.cover || '',
        year: m.year || '',
        durationMs: Number(m.durationMs || stub.durationMs || 0) || 0,
        no: Number(m.no || 0) || 0,
        fee: m.fee !== undefined ? m.fee : stub.fee
      };
    });
  }

  async function readContext() {
    const url = effectiveUrl();
    const doc = frameDoc();
    const parsed = G.page.parseUrl(url);
    let ctx = { kind: parsed.kind, id: parsed.id, name: '' };
    let stubs = [];

    if (ctx.kind === 'song' && ctx.id) {
      stubs = [{ id: ctx.id, name: '', artists: [], durationMs: 0 }];
      const pageInfo = G.page.readSongPageInfo(doc);
      if (pageInfo) stubs[0] = Object.assign(stubs[0], pageInfo);
    } else if (ctx.kind === 'playlist' && ctx.id) {
      ctx.name = G.page.readPlaylistName(doc) || '歌单 ' + ctx.id;
      stubs = G.page.readSongs(doc);
    } else if (parsed.id) {
      // 专辑 / 歌手等带 id 的列表页：按页面列出的歌曲处理
      const found = G.page.readSongs(doc);
      if (found.length) {
        ctx = { kind: 'playlist', id: parsed.id, name: G.page.readPlaylistName(doc) || '本页歌曲' };
        stubs = found;
      }
    } else {
      // 首页 / 发现页等无 id 页面：只处理正在播放的那一首
      const playing = G.page.readPlayingSongId(document);
      if (playing) {
        ctx = { kind: 'song', id: playing, name: '' };
        stubs = [{ id: playing, name: '', artists: [], durationMs: 0 }];
      }
    }

    // 去重
    const seen = new Set();
    stubs = stubs.filter((s) => {
      const id = String(s.id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });

    return { ctx, stubs };
  }

  async function refresh(force) {
    const url = effectiveUrl();
    if (!force && url === state.lastUrl && state.songs.length) return;
    state.lastUrl = url;

    let ctx, stubs;
    try {
      ({ ctx, stubs } = await readContext());
      // 歌单刚切换时 iframe 可能尚未载入完，稍等再读一次
      if (!stubs.length) {
        await G.sleep(900);
        ({ ctx, stubs } = await readContext());
      }
    } catch (e) {
      ctx = { kind: 'unknown', id: '', name: '' };
      stubs = [];
    }

    state.ctx = ctx;
    if (ctx.kind === 'song' && stubs.length) {
      state.ctx.name = '';
    }
    state.songs = await enrich(stubs);

    if (!state.running) {
      state.tasks = [];
      render();
    } else {
      render();
    }
  }

  /* ---------------- 渲染 ---------------- */
  let dirRefreshAt = 0;

  async function refreshDir(force) {
    const now = Date.now();
    if (!force && now - dirRefreshAt < 800) return;
    dirRefreshAt = now;

    const cfg = state.cfg;
    if (cfg.dirMode === 'fs' && state.rootHandle) {
      let granted = true;
      try {
        if (state.rootHandle.queryPermission) {
          granted = (await state.rootHandle.queryPermission({ mode: 'readwrite' })) === 'granted';
        }
      } catch (e) {
        granted = false;
      }
      G.ui.setDir({
        mode: 'fs',
        name: state.rootHandle.name,
        badge: granted ? '自定义' : '需授权',
        tone: granted ? 'ok' : 'warn'
      });
      return;
    }

    const sub = String(cfg.browserSubdir || '')
      .replace(/[\\/]+$/, '')
      .trim();
    G.ui.setDir({ mode: 'browser', name: sub || '下载目录', badge: '浏览器', tone: 'browser' });
  }

  function render() {
    const total = state.tasks.length || state.songs.length;
    const finished = state.tasks.filter((t) => t.status === 'done' || t.status === 'skip' || t.status === 'fail');
    const okCount = state.tasks.filter((t) => t.status === 'done').length;
    const skipCount = state.tasks.filter((t) => t.status === 'skip').length;

    let title = '未识别到歌曲';
    let label = '下载';
    let left = '';

    if (state.ctx.kind === 'song' && state.songs.length) {
      title = state.songs[0].name || '当前歌曲';
      left = (state.songs[0].artists || []).join(', ');
      label = '下载';
    } else if (state.songs.length) {
      title = state.ctx.name || '歌单';
      left = `${state.songs.length} 首歌曲`;
      label = `下载歌单(${state.songs.length})`;
    }

    if (state.running) {
      label = `下载中 ${finished.length}/${total}`;
    } else if (state.tasks.length && finished.length === state.tasks.length) {
      label = `再来一次(${total})`;
    }

    G.ui.setHeader(title, left, total ? `${finished.length}/${total}` : '0/0');
    G.ui.setButton(label, state.running, total ? finished.length / total : 0);
    G.ui.setTasks(state.tasks);

    const parts = [];
    if (okCount) parts.push(`成功 ${okCount}`);
    if (skipCount) parts.push(`跳过 ${skipCount}`);
    if (state.running) parts.push('正在下载，请勿关闭页面');
    if (!parts.length) parts.push('点「下载」开始，进度显示在按钮上');
    G.ui.setFooter(parts.join(' · '));

    G.ui.setPlaylistFolder(state.cfg.playlistFolder !== false);
    void refreshDir(false);
  }

  /* ---------------- 下载 ---------------- */
  function subDirParts() {
    if (state.ctx.kind === 'playlist' && state.cfg.playlistFolder !== false) {
      return [G.sanitizeName(state.ctx.name || '歌单', 60)];
    }
    return [];
  }

  function browserRelPath(subParts, fileName) {
    const base = (state.cfg.browserSubdir || '').replace(/[\\/]+$/, '').trim();
    return [base, ...subParts, fileName].filter(Boolean).join('/');
  }

  function candidateUrls(task) {
    const list = [];
    const id = String(task.id);

    // 1) 页面代发接口拿到的地址：带登录态，VIP 曲目也能拿到
    const api = state.playerUrls.get(id);
    if (api && api.url) list.push(String(api.url).replace(/^http:/i, 'https:'));

    // 2) 播放器实际请求过的地址（hook 捕获）
    const cached = state.urlCache.get(id);
    if (cached && Date.now() - cached.t < 30 * 60 * 1000) list.push(cached.url);

    // 3) 正在播放这首时，媒体元素上的地址
    const playingId = G.page.readPlayingSongId(document);
    if (state.mediaUrl && playingId && playingId === id) list.push(state.mediaUrl);

    // 4) 官方外链接口（免登录可用，VIP 曲目会被拒绝）
    list.push(`https://music.163.com/song/media/outer/url?id=${id}.mp3`);
    return Array.from(new Set(list.filter(Boolean)));
  }

  async function checkExists(subParts, fileName) {
    if (state.cfg.dirMode === 'fs' && state.rootHandle) {
      try {
        return await G.fs.exists(state.rootHandle, subParts, fileName);
      } catch (e) {
        return false;
      }
    }
    const res = await send({ type: 'NCM_CHECK_DOWNLOADED', filename: browserRelPath(subParts, fileName) });
    return !!(res && res.ok && res.exists);
  }

  async function saveAudio(key, task, subParts, fileName) {
    const useFs = state.cfg.dirMode === 'fs' && state.rootHandle;

    if (useFs) {
      let perm = false;
      try {
        perm = await G.fs.ensurePermission(state.rootHandle);
      } catch (e) {
        perm = false;
      }
      if (perm) {
        const taken = await send({ type: 'NCM_TAKE_BUFFER', key });
        if (!taken.ok) throw new Error(taken.error || '读取音频缓存失败');
        const bytes = b64ToBytes(taken.base64);
        const blob = new Blob([bytes], { type: 'audio/mpeg' });
        const size = await G.fs.writeFile(state.rootHandle, subParts, fileName, blob);
        if (!size) throw new Error('写入文件失败');
        await send({ type: 'NCM_DROP', key });
        return;
      }
      // 权限丢失：退回浏览器下载目录
      G.ui.toast('目录权限已过期，本次改为保存到浏览器下载目录');
    }

    const relPath = browserRelPath(subParts, fileName);
    const saved = await send({ type: 'NCM_SAVE_BLOB', key, filename: relPath, conflict: 'overwrite' });
    await send({ type: 'NCM_DROP', key });
    if (!saved || !saved.ok) throw new Error((saved && saved.error) || '保存失败');
  }

  async function runTask(task, subParts) {
    task.status = 'running';
    task.note = '';
    task.error = '';
    render();

    const cfg = state.cfg;
    const fileName = G.buildFileName(task, cfg);
    task.fileName = fileName;

    try {
      if (await checkExists(subParts, fileName)) {
        task.status = 'skip';
        task.note = '已跳过';
        render();
        return;
      }

      const key = G.uid();
      const urls = candidateUrls(task);
      const meta = {
        title: task.name,
        artists: task.artists || [],
        album: task.album || '',
        cover: task.cover || '',
        track: task.no || '',
        year: task.year || '',
        durationMs: task.durationMs || 0
      };
      const fetched = await send({ type: 'NCM_FETCH_AUDIO', urls, key, meta });
      if (!fetched || !fetched.ok) throw new Error((fetched && fetched.error) || '获取音频失败');

      if (cfg.verifyDuration && task.durationMs > 0) {
        const target = task.durationMs / 1000;
        const actual = Number(fetched.durationSec) || 0;
        const tol = Math.max(1, Number(cfg.durationTolerance) || 3);
        if (actual > 0 && Math.abs(actual - target) > tol) {
          await send({ type: 'NCM_DROP', key });
          throw new Error(`时长不符（实际 ${G.formatDuration(actual)}，应为 ${G.formatDuration(target)}），可能为试听片段`);
        }
        task.verified = actual > 0;
      }

      await saveAudio(key, task, subParts, fileName);
      task.status = 'done';
      task.note = task.verified === false && cfg.verifyDuration ? '已下载(未校验)' : '已下载';
    } catch (e) {
      task.status = 'fail';
      task.note = '下载失败';
      let msg = String((e && e.message) || e);
      const api = state.playerUrls.get(String(task.id));
      if (api && !api.url) {
        if (api.code === -110 || task.fee === 1) {
          msg += '（VIP 专享曲目：页面登录态没有播放权限，先在网页上播放一次该歌曲、或登录有会员的账号再试）';
        } else if (api.code === 404) {
          msg += '（该曲目在你的账号下不可播放，可能已下架或无版权）';
        }
      }
      task.error = msg;
    }
    render();
  }

  async function runPool(tasks, limit, subParts) {
    let cursor = 0;
    const workers = Array.from({ length: Math.max(1, Math.min(limit, tasks.length)) }, async () => {
      while (cursor < tasks.length) {
        const idx = cursor++;
        await runTask(tasks[idx], subParts);
      }
    });
    await Promise.all(workers);
  }

  async function startDownload() {
    if (state.running) {
      G.ui.toast('正在下载中…');
      return;
    }
    G.ui.toggle(true);
    await refresh(true);

    if (!state.songs.length) {
      G.ui.toast('没有识别到可下载的歌曲。\n请打开单曲页（song）或歌单页（playlist）后再试。');
      return;
    }

    if (state.cfg.dirMode === 'fs' && !state.rootHandle) {
      G.ui.toast('请先在面板顶部点「浏览…」选择一个本地下载目录');
      return;
    }

    state.tasks = state.songs.map((s) => ({
      id: s.id,
      name: s.name,
      artists: s.artists || [],
      album: s.album || '',
      cover: s.cover || '',
      year: s.year || '',
      durationMs: s.durationMs || 0,
      no: s.no || 0,
      fee: s.fee,
      status: 'pending',
      note: '',
      error: ''
    }));

    // 先把整页歌曲的播放地址一次性要到（页面上下文，带登录 Cookie）
    G.ui.setButton('解析地址…', true, 0);
    try {
      state.playerUrls = await requestPlayerUrls(state.tasks.map((t) => t.id));
    } catch (e) {
      state.playerUrls = new Map();
    }

    state.running = true;
    render();

    try {
      const limit = Math.max(1, Math.min(4, Number(state.cfg.concurrency) || 2));
      await runPool(state.tasks, limit, subDirParts());
    } finally {
      state.running = false;
      render();
    }

    const fail = state.tasks.filter((t) => t.status === 'fail').length;
    const ok = state.tasks.filter((t) => t.status === 'done').length;
    const skip = state.tasks.filter((t) => t.status === 'skip').length;
    let msg = `完成：成功 ${ok} · 跳过 ${skip} · 失败 ${fail}`;
    if (fail) msg += '\n失败项可先在网页上播放一次该歌曲，再点一次下载（能拿到该账号的真实播放链接）。';
    G.ui.toast(msg, fail ? 7000 : 4200);
  }

  /* ---------------- 交互 ---------------- */
  async function onPickDir() {
    try {
      const handle = await G.fs.pickRoot();
      state.rootHandle = handle;
      state.cfg = await G.saveConfig({ dirMode: 'fs' });
      await refreshDir(true);
      render();
      G.ui.toast('下载目录已切换为「' + handle.name + '」');
    } catch (e) {
      const name = String((e && e.name) || '');
      if (name === 'AbortError') return;
      G.ui.toast('选择目录失败：' + ((e && e.message) || e));
    }
  }

  /** 歌单是否下载到以歌单名命名的子目录 */
  async function onTogglePlaylistFolder(enabled) {
    state.cfg = await G.saveConfig({ playlistFolder: !!enabled });
    render();
  }

  G.ui.mount({
    onMain: startDownload,
    onPickDir,
    onTogglePlaylistFolder,
    onOptions: () => send({ type: 'NCM_OPEN_OPTIONS' }),
    onClear: () => {
      if (state.running) return;
      state.tasks = [];
      render();
    }
  });

  /* ---------------- 生命周期 ---------------- */
  const pendingReplies = new Map();

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d) return;

    // 主世界代发请求的回复
    if (d.__ncm_reply) {
      const fn = pendingReplies.get(d.__ncm_reply);
      if (fn) {
        pendingReplies.delete(d.__ncm_reply);
        fn(d);
      }
      return;
    }

    if (d.__ncm_hook !== true) return;
    const p = d.payload || {};
    if (d.kind === 'url' && p.id && p.url) {
      state.urlCache.set(String(p.id), { url: p.url, t: Date.now() });
      if (state.urlCache.size > 800) {
        const first = state.urlCache.keys().next().value;
        state.urlCache.delete(first);
      }
    } else if (d.kind === 'media' && p.url) {
      state.mediaUrl = p.url;
    }
  });

  /** 让页面（带登录 Cookie）代发 player/url 请求，拿到当前账号可用的播放地址 */
  function requestPlayerUrls(ids) {
    return new Promise((resolve) => {
      const list = Array.from(new Set(ids.map(String).filter(Boolean)));
      if (!list.length) return resolve(new Map());
      const reqId = 'pu_' + G.uid();
      const done = (map) => {
        clearTimeout(timer);
        pendingReplies.delete(reqId);
        resolve(map);
      };
      const timer = setTimeout(() => done(new Map()), 8000);
      pendingReplies.set(reqId, (d) => {
        const map = new Map();
        for (const it of d.items || []) map.set(String(it.id), it);
        done(map);
      });
      try {
        window.postMessage({ __ncm_cmd: true, cmd: 'playerUrl', ids: list, reqId }, '*');
      } catch (e) {
        done(new Map());
      }
    });
  }

  let frameBound = false;
  function bindFrame() {
    const f = findFrame();
    if (!f || frameBound) return;
    f.addEventListener('load', () => setTimeout(() => refresh(true), 400));
    frameBound = true;
  }

  window.addEventListener('hashchange', () => setTimeout(() => refresh(true), 400));

  (async () => {
    state.cfg = await G.getConfig();
    state.rootHandle = await G.fs.getRoot();
    render();
    await refresh(true);
    bindFrame();
  })();

  setInterval(() => {
    bindFrame();
    const playing = G.page.readPlayingSongId(document);
    if (playing !== state.lastPlayingId) {
      state.lastPlayingId = playing;
      state.mediaUrl = '';
    }
    const url = effectiveUrl();
    if (url !== state.lastUrl) refresh(true);
  }, 2000);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.ncmConfig) {
      state.cfg = Object.assign({}, G.DEFAULT_CONFIG, changes.ncmConfig.newValue || {});
      render();
    }
  });
})();
