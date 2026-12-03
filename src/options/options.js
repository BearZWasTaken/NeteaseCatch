/* 选项页逻辑 */
const DEFAULTS = {
  dirMode: 'browser',
  browserSubdir: 'NeteaseCatch',
  concurrency: 2,
  appendAlias: false,
  trackNumber: false,
  verifyDuration: true,
  durationTolerance: 3
};

// 页面上暴露的设置项（其余字段保留在存储里，走默认值）
const FIELDS = {
  dirMode: (el) => el.value,
  browserSubdir: (el) => el.value.trim() || 'NeteaseCatch',
  concurrency: (el) => Math.max(1, Math.min(4, Number(el.value) || 2))
};

async function load() {
  const got = await chrome.storage.local.get('ncmConfig');
  const cfg = Object.assign({}, DEFAULTS, got.ncmConfig || {});
  for (const key of Object.keys(FIELDS)) {
    const el = document.getElementById(key);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!cfg[key];
    else el.value = cfg[key];
  }
}

async function save() {
  const patch = {};
  for (const [key, read] of Object.entries(FIELDS)) {
    const el = document.getElementById(key);
    if (el) patch[key] = read(el);
  }
  const got = await chrome.storage.local.get('ncmConfig');
  const next = Object.assign({}, DEFAULTS, got.ncmConfig || {}, patch);
  await chrome.storage.local.set({ ncmConfig: next });
  const status = document.getElementById('status');
  status.textContent = '已保存 ✓';
  setTimeout(() => (status.textContent = ''), 2000);
}

document.addEventListener('DOMContentLoaded', () => {
  load();
  document.getElementById('save').addEventListener('click', save);
});
