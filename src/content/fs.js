/* 本地目录授权（File System Access API）：
 * 通过 window.showDirectoryPicker 让用户选择真实本地目录，句柄存 IndexedDB，可直接写盘。
 */
(function (root) {
  const G = (root.NCM = root.NCM || {});
  const FS = (G.fs = G.fs || {});
  const DB_NAME = 'neteasecatch';
  const STORE = 'handles';
  const KEY = 'download-root';

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbSet(key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  FS.supported = () => typeof window.showDirectoryPicker === 'function';

  FS.getRoot = async () => {
    try {
      const handle = await idbGet(KEY);
      return handle || null;
    } catch (e) {
      return null;
    }
  };

  /** 必须由用户手势直接触发 */
  FS.pickRoot = async () => {
    if (!FS.supported()) throw new Error('当前浏览器无法选择文件夹，请升级到较新的 Chrome / Edge');
    const handle = await window.showDirectoryPicker({ id: 'neteasecatch-root', mode: 'readwrite' });
    // 立刻申请写权限，Chrome 会记住该站点对该目录的授权
    if (handle.requestPermission) {
      const state = await handle.requestPermission({ mode: 'readwrite' });
      if (state !== 'granted') throw new Error('目录写入权限未授予');
    }
    await idbSet(KEY, handle);
    return handle;
  };

  /** 校验 / 恢复权限（需要用户手势才能弹窗） */
  FS.ensurePermission = async (handle) => {
    if (!handle) return false;
    const opts = { mode: 'readwrite' };
    if (handle.queryPermission) {
      const state = await handle.queryPermission(opts);
      if (state === 'granted') return true;
    }
    if (handle.requestPermission) {
      const state = await handle.requestPermission(opts);
      return state === 'granted';
    }
    return true;
  };

  async function getDir(root, parts, create) {
    let dir = root;
    for (const p of parts) {
      if (!p) continue;
      dir = await dir.getDirectoryHandle(p, { create });
    }
    return dir;
  }

  async function getFileHandleAt(root, parts, name) {
    const dir = await getDir(root, parts, false);
    return dir.getFileHandle(name);
  }

  /** 目标文件是否已存在（且非空） */
  FS.exists = async (root, parts, name) => {
    try {
      const fh = await getFileHandleAt(root, parts, name);
      const file = await fh.getFile();
      return file.size > 0;
    } catch (e) {
      return false;
    }
  };

  /** 写入文件 */
  FS.writeFile = async (root, parts, name, blob) => {
    const dir = await getDir(root, parts, true);
    const fh = await dir.getFileHandle(name, { create: true });
    const writable = await fh.createWritable();
    try {
      await writable.write(blob);
    } finally {
      await writable.close();
    }
    const file = await fh.getFile();
    return file.size;
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
