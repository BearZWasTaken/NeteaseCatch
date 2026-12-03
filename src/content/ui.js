/* 悬浮 UI： [ 下载 ][∨]  +  可展开面板（顶部显示下载目录名，可点击「浏览…」更换） */
(function (root) {
  const G = (root.NCM = root.NCM || {});
  const UI = (G.ui = {});

  const STATUS_TEXT = {
    pending: '等待中',
    running: '下载中',
    done: '已下载',
    skip: '已跳过',
    fail: '下载失败'
  };

  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .wrap {
    position: relative;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", Roboto, sans-serif;
    font-size: 13px; color: #fff; user-select: none;
    filter: drop-shadow(0 6px 24px rgba(0,0,0,.45));
  }
  .bar { display: flex; gap: 6px; align-items: stretch; }
  .btn {
    position: relative; overflow: hidden;
    height: 40px; padding: 0 20px; border: 0; border-radius: 20px;
    background: linear-gradient(135deg, #ec4141, #d22f2f);
    color: #fff; font-size: 14px; font-weight: 600; letter-spacing: .5px;
    cursor: pointer; transition: transform .12s ease, box-shadow .2s ease;
    box-shadow: 0 4px 14px rgba(236,65,65,.4);
    display: flex; align-items: center; justify-content: center; min-width: 104px;
  }
  .btn:hover { transform: translateY(-1px); }
  .btn:active { transform: translateY(0); }
  .btn.busy { cursor: progress; background: #2b2b31; box-shadow: none; }
  .btn .fill {
    position: absolute; inset: 0 auto 0 0; width: 0%;
    background: linear-gradient(90deg, #ec4141, #ff6b6b);
    transition: width .3s ease; z-index: 0;
  }
  .btn .txt { position: relative; z-index: 1; white-space: nowrap; }
  .caret {
    width: 40px; height: 40px; border-radius: 20px; border: 0; cursor: pointer;
    background: #2b2b31; color: #fff; font-size: 13px; line-height: 1;
    transition: background .2s ease, transform .2s ease;
  }
  .caret:hover { background: #3a3a42; }
  .caret.open { transform: rotate(180deg); }
  .panel {
    margin-bottom: 8px; width: 340px; max-height: 440px; display: flex; flex-direction: column;
    background: rgba(22,22,26,.97); border: 1px solid rgba(255,255,255,.08);
    border-radius: 14px; overflow: hidden;
  }
  .panel[hidden] { display: none; }
  .head { padding: 12px 14px 8px; border-bottom: 1px solid rgba(255,255,255,.07); }
  .title { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sub { margin-top: 3px; font-size: 12px; color: #9d9da6; display: flex; justify-content: space-between; gap: 10px; }

  .dir { padding: 10px 14px; border-bottom: 1px solid rgba(255,255,255,.07); background: rgba(255,255,255,.02); }
  .dir-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
  .dir-label { font-size: 11px; color: #9d9da6; letter-spacing: .3px; }
  .badge {
    font-size: 10px; line-height: 1; padding: 3px 7px; border-radius: 6px;
    background: rgba(236,65,65,.16); color: #ff8a8a; border: 1px solid rgba(236,65,65,.3);
  }
  .badge.browser { background: rgba(255,255,255,.07); color: #b9b9c2; border-color: rgba(255,255,255,.12); }
  .badge.warn { background: rgba(255,179,0,.14); color: #ffc94d; border-color: rgba(255,179,0,.32); }
  .dir-row { display: flex; gap: 8px; align-items: center; }
  .dir-path {
    flex: 1; min-width: 0; height: 30px; line-height: 30px; padding: 0 10px;
    background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.1);
    border-radius: 8px; color: #ececf2; font-size: 12px;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .dir-browse {
    flex: none; height: 30px; padding: 0 13px; border: 0; border-radius: 8px;
    background: #ec4141; color: #fff; font-size: 12px; font-weight: 600; cursor: pointer;
  }
  .dir-browse:hover { filter: brightness(1.08); }

  .opt { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 10px; }
  .opt-label { font-size: 12px; color: #c3c3cd; }
  .switch {
    flex: none; position: relative; width: 34px; height: 18px; padding: 0; border: 0;
    border-radius: 9px; background: #3a3a42; cursor: pointer;
    transition: background .18s ease;
  }
  .switch::after {
    content: ""; position: absolute; top: 2px; left: 2px;
    width: 14px; height: 14px; border-radius: 50%; background: #fff;
    transition: transform .18s ease;
  }
  .switch.on { background: #ec4141; }
  .switch.on::after { transform: translateX(16px); }

  .actions { display: flex; gap: 8px; padding: 10px 14px; border-bottom: 1px solid rgba(255,255,255,.07); }
  .mini {
    flex: 1; height: 28px; border-radius: 8px; border: 1px solid rgba(255,255,255,.12);
    background: rgba(255,255,255,.05); color: #ddd; font-size: 12px; cursor: pointer;
  }
  .mini:hover { background: rgba(255,255,255,.12); color: #fff; }
  .list { margin: 0; padding: 4px 0; list-style: none; overflow-y: auto; flex: 1; }
  .list li {
    display: flex; align-items: center; gap: 8px; padding: 7px 14px; font-size: 12px; line-height: 1.35;
  }
  .list li:hover { background: rgba(255,255,255,.04); }

  .fail-box {
    flex: none; display: flex; flex-direction: column;
    border-top: 1px solid rgba(236,65,65,.35);
    background: rgba(236,65,65,.09);
  }
  .fail-box[hidden] { display: none; }
  .fail-title {
    display: flex; align-items: center; gap: 6px;
    padding: 8px 14px 6px; font-size: 12px; font-weight: 700;
    color: #ff5252; letter-spacing: .3px;
  }
  .fail-title::before {
    content: ""; width: 3px; height: 12px; border-radius: 2px; background: #ff5252; flex: none;
  }
  .fail-list { flex: none; max-height: 132px; }
  .fail-list li { padding: 6px 14px; }
  .fail-list .nm { color: #ffb3b3; }
  .fail-list .ar { color: #b06a6a; }
  .fail-list .tag { color: #ff5252; }
  .dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: #666; }
  .dot.running { background: #ffb300; animation: pulse 1s infinite; }
  .dot.done { background: #33c46b; }
  .dot.skip { background: #4f8cff; }
  .dot.fail { background: #ec4141; }
  @keyframes pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
  .meta { flex: 1; min-width: 0; }
  .nm { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #eee; }
  .ar { display: block; color: #8b8b94; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tag { flex: none; font-size: 11px; color: #9d9da6; }
  .tag.done { color: #33c46b; }
  .tag.running { color: #ffb300; }
  .tag.fail { color: #ff6b6b; }
  .tag.skip { color: #4f8cff; }
  .foot { padding: 8px 14px; border-top: 1px solid rgba(255,255,255,.07); font-size: 11px; color: #7d7d86; }
  .toast {
    position: absolute; right: 0; bottom: 52px; max-width: 320px;
    background: rgba(0,0,0,.86); color: #fff; padding: 8px 12px; border-radius: 8px;
    font-size: 12px; line-height: 1.5; opacity: 0; transition: opacity .2s ease; pointer-events: none;
    white-space: pre-wrap;
  }
  .toast.show { opacity: 1; }
  `;

  let shadow, refs = {};

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function setProgress(ratio) {
    if (!refs.fill) return;
    const pct = Math.max(0, Math.min(1, ratio || 0)) * 100;
    refs.fill.style.width = pct.toFixed(1) + '%';
  }

  UI.mount = function (handlers) {
    if (refs.host) return;
    const host = document.createElement('div');
    host.id = 'neteasecatch-root';
    host.style.cssText = 'position:fixed;right:24px;bottom:84px;z-index:2147483647;';
    shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;

    const wrap = el('div', 'wrap');
    const panel = el('div', 'panel');
    panel.hidden = true;

    /* —— 顶部：下载目录 —— */
    const dirBox = el('div', 'dir');
    const dirHead = el('div', 'dir-head');
    const dirLabel = el('span', 'dir-label', '下载目录');
    const dirBadge = el('span', 'badge', '未设置');
    dirHead.append(dirLabel, dirBadge);
    const dirRow = el('div', 'dir-row');
    const dirPath = el('div', 'dir-path', '读取中…');
    const dirBtn = el('button', 'dir-browse', '浏览…');
    dirBtn.type = 'button';
    dirRow.append(dirPath, dirBtn);

    const optRow = el('div', 'opt');
    const optLabel = el('span', 'opt-label', '歌单下载到单独目录');
    const optSwitch = el('button', 'switch');
    optSwitch.type = 'button';
    optSwitch.setAttribute('role', 'switch');
    optSwitch.setAttribute('aria-checked', 'false');
    optRow.append(optLabel, optSwitch);

    dirBox.append(dirHead, dirRow, optRow);

    /* —— 页面信息 —— */
    const head = el('div', 'head');
    const title = el('div', 'title', '正在识别页面…');
    const sub = el('div', 'sub');
    const subLeft = el('span', '', '');
    const subRight = el('span', '', '0/0');
    sub.append(subLeft, subRight);
    head.append(title, sub);

    /* —— 工具按钮 —— */
    const actions = el('div', 'actions');
    const btnOpt = el('button', 'mini', '偏好设置');
    const btnClear = el('button', 'mini', '清空列表');
    [btnOpt, btnClear].forEach((b) => (b.type = 'button'));
    actions.append(btnOpt, btnClear);

    const list = el('ul', 'list');

    const failBox = el('div', 'fail-box');
    failBox.hidden = true;
    const failTitle = el('div', 'fail-title', '下载失败 0 首');
    const failList = el('ul', 'list fail-list');
    failBox.append(failTitle, failList);

    const foot = el('div', 'foot', '点「下载」开始，进度会显示在按钮上。');
    panel.append(dirBox, head, actions, list, failBox, foot);

    const bar = el('div', 'bar');
    const btn = el('button', 'btn');
    btn.type = 'button';
    const fill = el('span', 'fill');
    const txt = el('span', 'txt', '下载');
    btn.append(fill, txt);
    const caret = el('button', 'caret', '∨');
    caret.type = 'button';
    bar.append(btn, caret);

    const toast = el('div', 'toast', '');

    wrap.append(panel, bar, toast);
    shadow.append(style, wrap);
    document.documentElement.appendChild(host);

    refs = {
      host,
      panel,
      dirPath,
      dirBadge,
      dirBtn,
      optSwitch,
      title,
      subLeft,
      subRight,
      list,
      failBox,
      failTitle,
      failList,
      foot,
      btn,
      fill,
      txt,
      caret,
      toast
    };

    btn.addEventListener('click', () => handlers.onMain && handlers.onMain());
    caret.addEventListener('click', () => UI.toggle());
    dirBtn.addEventListener('click', () => handlers.onPickDir && handlers.onPickDir());
    optSwitch.addEventListener('click', () => {
      const next = !optSwitch.classList.contains('on');
      UI.setPlaylistFolder(next);
      if (handlers.onTogglePlaylistFolder) handlers.onTogglePlaylistFolder(next);
    });
    btnOpt.addEventListener('click', () => handlers.onOptions && handlers.onOptions());
    btnClear.addEventListener('click', () => handlers.onClear && handlers.onClear());
  };

  UI.toggle = function (force) {
    if (!refs.panel) return;
    const open = typeof force === 'boolean' ? force : refs.panel.hidden;
    refs.panel.hidden = !open;
    refs.caret.classList.toggle('open', open);
  };

  /** 更新目录展示：{ mode:'fs'|'browser', name, badge, tone:'ok'|'warn' } */
  UI.setDir = function (info) {
    if (!refs.dirPath) return;
    info = info || {};
    const name = info.name || '';
    if (refs.dirPath.textContent !== name) refs.dirPath.textContent = name;
    refs.dirPath.title = `当前下载目录：${name}`;
    const badgeText = info.badge || (info.mode === 'fs' ? '自定义' : '浏览器');
    if (refs.dirBadge.textContent !== badgeText) refs.dirBadge.textContent = badgeText;
    refs.dirBadge.className = 'badge' + (info.tone === 'warn' ? ' warn' : info.mode === 'fs' ? '' : ' browser');
    const btnText = info.mode === 'fs' ? '更换' : '浏览…';
    if (refs.dirBtn.textContent !== btnText) refs.dirBtn.textContent = btnText;
  };

  /** 歌单是否下载到单独目录 */
  UI.setPlaylistFolder = function (on) {
    if (!refs.optSwitch) return;
    refs.optSwitch.classList.toggle('on', !!on);
    refs.optSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
    refs.optSwitch.title = on ? '歌单会下载到以歌单名命名的子目录' : '歌单直接下载到当前目录';
  };

  UI.setHeader = function (title, left, right) {
    if (!refs.title) return;
    if (title != null) refs.title.textContent = title;
    if (left != null) refs.subLeft.textContent = left;
    if (right != null) refs.subRight.textContent = right;
  };

  UI.setButton = function (label, busy, ratio) {
    if (!refs.btn) return;
    if (label != null) refs.txt.textContent = label;
    refs.btn.classList.toggle('busy', !!busy);
    setProgress(busy ? ratio || 0 : 0);
  };

  UI.setFooter = function (text) {
    if (refs.foot) refs.foot.textContent = text;
  };

  function updateItem(li, t) {
    const r = li && li.__refs;
    if (!r) return;
    const name = t.name || t.fileName || String(t.id);
    if (r.nm.textContent !== name) r.nm.textContent = name;
    const arText = (t.artists || []).join(', ');
    if (r.ar.textContent !== arText) r.ar.textContent = arText;
    r.dot.className = 'dot ' + t.status;
    const tagText = t.note || STATUS_TEXT[t.status] || '';
    if (r.tag.textContent !== tagText) r.tag.textContent = tagText;
    r.tag.className = 'tag ' + t.status;
    li.title = t.error || '';
  }

  /** 按歌曲 id 序列做增量渲染：顺序/成员不变时只更新字段，变了才重建 */
  function renderList(ul, items) {
    const sig = items.map((t) => t.id).join(',');
    if (ul.__sig !== sig) {
      ul.textContent = '';
      for (const t of items) {
        const li = el('li');
        const dot = el('span', 'dot');
        const meta = el('span', 'meta');
        const nm = el('span', 'nm');
        const ar = el('span', 'ar');
        meta.append(nm, ar);
        const tag = el('span', 'tag');
        li.append(dot, meta, tag);
        li.__refs = { dot, nm, ar, tag };
        ul.appendChild(li);
      }
      ul.__sig = sig;
    }
    for (let i = 0; i < items.length; i++) updateItem(ul.children[i], items[i]);
  }

  UI.setTasks = function (tasks) {
    if (!refs.list) return;
    const failed = tasks.filter((t) => t.status === 'fail');
    const rest = tasks.filter((t) => t.status !== 'fail');
    renderList(refs.list, rest);
    renderList(refs.failList, failed);
    refs.failBox.hidden = failed.length === 0;
    const text = `下载失败 ${failed.length} 首`;
    if (refs.failTitle.textContent !== text) refs.failTitle.textContent = text;
  };

  let toastTimer = null;
  UI.toast = function (text, ms) {
    if (!refs.toast) return;
    refs.toast.textContent = text;
    refs.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => refs.toast.classList.remove('show'), ms || 3200);
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
