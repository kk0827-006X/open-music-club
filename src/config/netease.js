// 网站账号与网易云账号独立；只有后端启动入口读取真实环境配置。
function createNeteaseAuthConfig(env = process.env) {
  const mode = env.NETEASE_AUTH_MODE || 'anonymous';
  if (!['anonymous', 'qrcode'].includes(mode))
    throw new Error('NETEASE_AUTH_MODE 只能为 anonymous 或 qrcode，已停用共享手机号登录');
  if (mode === 'anonymous') return { mode };
  const storage = env.NETEASE_SESSION_STORAGE || 'encrypted';
  if (!['encrypted', 'memory'].includes(storage))
    throw new Error('NETEASE_SESSION_STORAGE 只能为 encrypted 或 memory');
  if (storage === 'memory') return { mode, storage };
  const encryptionKey = env.NETEASE_SESSION_ENCRYPTION_KEY;
  const key = Buffer.from(encryptionKey || '', 'base64');
  if (key.length !== 32 || key.toString('base64') !== encryptionKey)
    throw new Error('NETEASE_SESSION_ENCRYPTION_KEY 必须为32字节标准Base64密钥');
  return { mode, storage, encryptionKey };
}
module.exports = { createNeteaseAuthConfig };
