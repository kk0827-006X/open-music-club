const KEY = 'omc:archive-low-quality';

export function readLowArchiveQuality() {
  const compact = typeof window !== 'undefined' && window.innerWidth <= 900;
  try {
    const value = window.localStorage.getItem(KEY);
    return value === 'true' || (value !== 'false' && compact);
  } catch {
    return compact;
  }
}

export function saveLowArchiveQuality(enabled: boolean) {
  try {
    window.localStorage.setItem(KEY, String(enabled));
  } catch {
    /* 存储不可用时仍在当前会话生效。 */
  }
}
