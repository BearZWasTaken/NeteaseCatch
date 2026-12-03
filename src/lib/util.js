/* 通用工具：文件名清洗、时长格式化等（content / offscreen 共用） */
(function (root) {
  const G = (root.NCM = root.NCM || {});

  // Windows 文件名禁止的符号
  const FORBIDDEN = /[\\/:*?"<>|]/g;
  // 控制字符 + 零宽字符 + 双向文本格式字符（U+200B-U+200F、U+202A-U+202E、U+2060-U+206F…）。
  // 它们肉眼不可见，但会让 Chrome 的下载器拒绝整个文件名 —— 部分歌曲名里确实带着 U+202C。
  const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g;
  // Windows 保留设备名，不能直接当文件名
  const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

  /** 按 UTF-8 字节数截断，避免超过文件系统单段 255 字节限制 */
  function truncateBytes(str, maxBytes) {
    const enc = new TextEncoder();
    if (enc.encode(str).length <= maxBytes) return str;
    let out = '';
    let bytes = 0;
    for (const ch of str) {
      const b = enc.encode(ch).length;
      if (bytes + b > maxBytes) break;
      out += ch;
      bytes += b;
    }
    return out;
  }

  G.sanitizeName = function (input, maxBytes = 190) {
    let s = String(input == null ? '' : input)
      .replace(INVISIBLE, '')
      .replace(FORBIDDEN, '')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+/, '')
      .replace(/[.\s]+$/, '')
      .trim();
    if (WIN_RESERVED.test(s)) s = '_' + s;
    if (!s) s = '未知歌曲';
    s = truncateBytes(s, maxBytes).replace(/[.\s]+$/, '');
    return s || '未知歌曲';
  };

  /** 歌手数组 -> "A,B,C"（接网易云客户端命名习惯用逗号无空格） */
  G.joinArtists = function (artists) {
    if (!artists) return '';
    const list = Array.isArray(artists) ? artists : [artists];
    return list
      .map((a) => (typeof a === 'string' ? a : a && a.name))
      .filter(Boolean)
      .map((s) => String(s).trim())
      .filter(Boolean)
      .join(',');
  };

  /**
   * 生成最终文件名，对齐网易云官方客户端的命名习惯：
   *   "Alan Walker,K-391,Boy In Space - Paradise (PUBG MOBILE合作曲).mp3"
   * - 歌手之间用逗号，最多保留前三位
   * - Windows 不允许的符号直接去掉（官方是删，不是替换）
   */
  G.buildFileName = function (song, cfg) {
    cfg = cfg || {};
    const rawArtists = Array.isArray(song.artists) ? song.artists : song.artists ? [song.artists] : [];
    const artists = G.joinArtists(rawArtists.slice(0, 3));
    let title = String(song.name || song.title || song.id || '').trim() || String(song.id || '');

    if (cfg.appendAlias && Array.isArray(song.alias) && song.alias.length) {
      const extra = song.alias
        .map((a) => String(a || '').trim())
        .filter((a) => a && !title.includes(a));
      if (extra.length && !/[（(][^（）()]*[)）]\s*$/.test(title)) {
        title = `${title} (${extra.join('; ')})`;
      }
    }

    let base = artists ? `${artists} - ${title}` : title;
    if (cfg.trackNumber && song.no) {
      base = `${String(song.no).padStart(2, '0')} ${base}`;
    }
    // ".mp3" 占 4 字节，留余量
    return G.sanitizeName(base, 200) + '.mp3';
  };

  /** "04:12" / "01:02:03" -> 秒 */
  G.parseClock = function (text) {
    if (!text) return 0;
    const parts = String(text).trim().split(':').map((x) => parseInt(x, 10));
    if (parts.some(Number.isNaN)) return 0;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  };

  G.formatDuration = function (sec) {
    if (!sec || !isFinite(sec)) return '--:--';
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const mm = h ? String(m).padStart(2, '0') : String(m);
    return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
  };

  G.sleep = function (ms) {
    return new Promise((r) => setTimeout(r, ms));
  };

  G.uid = function () {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  };

  /** 默认配置 */
  G.DEFAULT_CONFIG = {
    dirMode: 'browser', // 'fs' = 自定义目录（需授权），'browser' = 浏览器下载目录 + 子目录
    browserSubdir: 'NeteaseCatch',
    playlistFolder: true, // 歌单下载到以歌单名命名的子目录
    concurrency: 2,
    appendAlias: false,
    trackNumber: false,
    verifyDuration: true,
    durationTolerance: 3 // 秒
  };

  G.getConfig = async function () {
    try {
      const got = await chrome.storage.local.get('ncmConfig');
      return Object.assign({}, G.DEFAULT_CONFIG, got.ncmConfig || {});
    } catch (e) {
      return Object.assign({}, G.DEFAULT_CONFIG);
    }
  };

  G.saveConfig = async function (patch) {
    const cur = await G.getConfig();
    const next = Object.assign({}, cur, patch || {});
    await chrome.storage.local.set({ ncmConfig: next });
    return next;
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
