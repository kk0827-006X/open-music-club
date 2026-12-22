const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['https:', 'http:']);
const ALLOWED_MEDIA_COMMANDS = new Set(['toggle', 'previous', 'next']);
const MAX_TEXT_LENGTH = 80;

function parseOrigin(urlValue) {
  if (typeof urlValue !== 'string' || !urlValue.trim()) return null;
  try {
    return new URL(urlValue).origin;
  } catch {
    return null;
  }
}

function isSameOriginUrl(urlValue, targetOrigin) {
  const origin = parseOrigin(urlValue);
  return Boolean(origin && origin === targetOrigin);
}

/**
 * 仅允许安全公网协议交由系统默认浏览器打开，拒绝 file: / javascript: / data: 等危险协议。
 */
function isSafeExternalUrl(urlValue, targetOrigin) {
  if (typeof urlValue !== 'string' || !urlValue.trim()) return false;
  try {
    const parsed = new URL(urlValue);
    if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) return false;
    return parsed.origin !== targetOrigin;
  } catch {
    return false;
  }
}

/**
 * 校验媒体权限请求：
 * - 必须来自目标站点同源
 * - 放行麦克风音频权限（media 且不含 video），用于音频实验室听歌识曲与语音弹幕
 * - 放行同源剪贴板写入（clipboard-sanitized-write），用于复制一起听邀请链接
 * - 明确拒绝摄像头（video）及其他未授权能力（定位、通知、USB、蓝牙等）
 */
function evaluatePermission({ permission, requestingOrigin, targetOrigin, details = {} }) {
  if (!requestingOrigin || requestingOrigin !== targetOrigin) {
    return { allowed: false, needsMicrophoneAccess: false };
  }
  if (permission === 'clipboard-sanitized-write') {
    return { allowed: true, needsMicrophoneAccess: false };
  }
  if (permission === 'media') {
    const mediaTypes = Array.isArray(details.mediaTypes) ? details.mediaTypes : null;
    const singleMediaType = typeof details.mediaType === 'string' ? details.mediaType : null;
    if (singleMediaType && singleMediaType !== 'audio') {
      return { allowed: false, needsMicrophoneAccess: false };
    }
    if (mediaTypes) {
      if (mediaTypes.length === 0 || mediaTypes.some((type) => type !== 'audio')) {
        return { allowed: false, needsMicrophoneAccess: false };
      }
    }
    return { allowed: true, needsMicrophoneAccess: true };
  }
  return { allowed: false, needsMicrophoneAccess: false };
}

function cleanLabel(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t\0]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_LENGTH);
}

function sanitizePlaybackState(input) {
  if (!input || typeof input !== 'object') {
    return { title: '', artist: '', playing: false, canPrevious: false, canNext: false };
  }
  return {
    title: cleanLabel(input.title),
    artist: cleanLabel(input.artist),
    playing: Boolean(input.playing),
    canPrevious: Boolean(input.canPrevious),
    canNext: Boolean(input.canNext),
  };
}

function isValidMediaCommand(command) {
  return typeof command === 'string' && ALLOWED_MEDIA_COMMANDS.has(command);
}

module.exports = {
  parseOrigin,
  isSameOriginUrl,
  isSafeExternalUrl,
  evaluatePermission,
  sanitizePlaybackState,
  isValidMediaCommand,
};
