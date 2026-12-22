const DEFAULT_APP_URL = 'https://webkk.xyz';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function isLoopbackHost(hostname) {
  return LOOPBACK_HOSTS.has(String(hostname || '').toLowerCase());
}

/**
 * 解析桌面端连接地址：
 * - 默认固定连接正式 HTTPS 站点 https://webkk.xyz
 * - 开发/测试可通过 OMC_DESKTOP_URL 覆盖，但明文 HTTP 仅限本机回环地址，禁止明文公网地址
 */
function resolveDesktopConfig(env = process.env) {
  const raw = (env.OMC_DESKTOP_URL || DEFAULT_APP_URL).trim();
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('OMC_DESKTOP_URL 必须是合法的 URL');
  }
  if (parsed.username || parsed.password) {
    throw new Error('OMC_DESKTOP_URL 不允许包含账号或密码');
  }
  if (parsed.protocol !== 'https:') {
    if (parsed.protocol !== 'http:' || !isLoopbackHost(parsed.hostname)) {
      throw new Error('桌面端只允许连接 HTTPS 站点或本机回环开发地址');
    }
  }
  return {
    appName: 'Open Music Club',
    targetUrl: parsed.href,
    targetOrigin: parsed.origin,
    isLoopback: isLoopbackHost(parsed.hostname),
    sessionPartition: 'persist:omc',
    shortcuts: Object.freeze({
      toggle: 'CommandOrControl+Shift+Space',
      previous: 'CommandOrControl+Shift+Left',
      next: 'CommandOrControl+Shift+Right',
    }),
  };
}

module.exports = {
  DEFAULT_APP_URL,
  isLoopbackHost,
  resolveDesktopConfig,
};
