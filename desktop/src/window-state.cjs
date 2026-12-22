const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_WINDOW_STATE = Object.freeze({
  width: 1280,
  height: 820,
  minWidth: 920,
  minHeight: 620,
});

function isVisibleOnDisplays(bounds, displays) {
  if (!Array.isArray(displays) || displays.length === 0) return true;
  if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return false;
  return displays.some((display) => {
    const area = display?.workArea;
    if (!area) return false;
    const overlapX =
      Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapY =
      Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    return overlapX >= 120 && overlapY >= 120;
  });
}

function loadWindowState(filePath, displays = []) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    const width = Number.isSafeInteger(parsed.width)
      ? Math.max(DEFAULT_WINDOW_STATE.minWidth, parsed.width)
      : DEFAULT_WINDOW_STATE.width;
    const height = Number.isSafeInteger(parsed.height)
      ? Math.max(DEFAULT_WINDOW_STATE.minHeight, parsed.height)
      : DEFAULT_WINDOW_STATE.height;
    const state = {
      width,
      height,
      maximized: Boolean(parsed.maximized),
    };
    if (Number.isSafeInteger(parsed.x) && Number.isSafeInteger(parsed.y)) {
      const candidate = { x: parsed.x, y: parsed.y, width, height };
      if (isVisibleOnDisplays(candidate, displays)) {
        state.x = parsed.x;
        state.y = parsed.y;
      }
    }
    return state;
  } catch {
    return {
      width: DEFAULT_WINDOW_STATE.width,
      height: DEFAULT_WINDOW_STATE.height,
      maximized: false,
    };
  }
}

function saveWindowState(filePath, bounds, maximized) {
  if (!bounds || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) return;
  const payload = {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.max(DEFAULT_WINDOW_STATE.minWidth, Math.round(bounds.width)),
    height: Math.max(DEFAULT_WINDOW_STATE.minHeight, Math.round(bounds.height)),
    maximized: Boolean(maximized),
  };
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
  } catch {
    // 窗口位置保存失败不阻塞主流程。
  }
}

module.exports = {
  DEFAULT_WINDOW_STATE,
  isVisibleOnDisplays,
  loadWindowState,
  saveWindowState,
};
