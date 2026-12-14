// 版本和大小由真实模型测试核对，替换 GLB 时同步更新。
export const modelBytes = 3565116;
export const modelVersion = 'dda42b9b3b471d11c69820a64084d254a64b27761287ab0e35dd8387ec0a0bed';

export async function matchesVersion(data: ArrayBuffer) {
  if (data.byteLength !== modelBytes) return false;
  const digest = await crypto.subtle.digest('SHA-256', data);
  return (
    Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('') ===
    modelVersion
  );
}

// 只缓存公开模型。存储被禁用、升级阻塞或配额不足时不影响进入音乐库。
async function access(data?: ArrayBuffer) {
  return new Promise<ArrayBuffer | undefined>((resolve) => {
    let finished = false;
    const finish = (value?: ArrayBuffer) => {
      finished = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(), 800);
    const open = window.indexedDB.open('omc-archive', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('models');
    open.onerror = open.onblocked = () => finish();
    open.onsuccess = () => {
      const db = open.result;
      try {
        if (finished) return;
        const tx = db.transaction('models', data ? 'readwrite' : 'readonly');
        const store = tx.objectStore('models');
        tx.onabort = () => finish();
        if (data) {
          store.clear();
          store.put(data, modelVersion);
          tx.oncomplete = () => finish();
        } else {
          const read = store.get(modelVersion);
          read.onsuccess = () => finish(read.result);
        }
      } catch {
        finish();
      } finally {
        db.close();
      }
    };
  });
}

export async function cachedModel() {
  try {
    if (!window.indexedDB || !window.crypto?.subtle) return;
    const data = await access();
    if (data instanceof ArrayBuffer && (await matchesVersion(data))) return data;
  } catch {
    return;
  }
}

export function saveModel(data: ArrayBuffer) {
  void access(data).catch(() => undefined);
}
