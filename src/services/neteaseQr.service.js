const { randomBytes, createHash } = require('node:crypto');
const QRCode = require('qrcode');
const { createNeteaseSessionStore } = require('../db/neteaseSession');
const failure = (status, message) => {
  throw Object.assign(new Error(message), { qrError: true, status });
};
const ownerHash = (value) => createHash('sha256').update(value).digest('hex');
function createNeteaseQrService({ database, neteaseService, auth, now = Date.now }) {
  const pending = new Map();
  let closed = false;
  function discard(userId, entry = pending.get(userId)) {
    if (!entry || pending.get(userId) !== entry) return;
    clearTimeout(entry.timer);
    pending.delete(userId);
  }
  const enabled = auth.mode === 'qrcode' && typeof neteaseService.configureQrStore === 'function';
  if (enabled) neteaseService.configureQrStore(createNeteaseSessionStore(database, auth));
  function available() {
    if (closed || !enabled) failure(503, '扫码登录未启用，请检查服务器配置');
  }
  function current(userId, sessionId, ticket) {
    available();
    const entry = pending.get(userId);
    if (!entry || entry.expiresAt <= now()) {
      discard(userId);
      failure(410, '二维码已过期，请重新生成');
    }
    if (entry.owner !== ownerHash(sessionId) || entry.ticket !== ticket)
      failure(403, '扫码会话不属于当前登录，请重新生成');
    return entry;
  }
  return {
    status(userId) {
      const state = neteaseService.accountStatus?.(userId) || {
        mode: auth.mode,
        connected: false,
        storage: 'memory',
        storageError: false,
      };
      return { success: true, enabled, ...state };
    },
    async start(userId, sessionId, signal) {
      available();
      const previous = pending.get(userId);
      if (previous && previous.expiresAt > now() && previous.owner !== ownerHash(sessionId))
        failure(409, '此账号已在其他设备扫码，请稍后再试');
      const entry = {
        owner: ownerHash(sessionId),
        ticket: randomBytes(24).toString('base64url'),
        expiresAt: now() + 180000,
        key: '',
        busy: false,
        lastPoll: -Infinity,
      };
      discard(userId);
      pending.set(userId, entry);
      entry.timer = setTimeout(() => discard(userId, entry), 180000);
      entry.timer.unref();
      const abort = () => {
        discard(userId, entry);
      };
      signal?.addEventListener('abort', abort, { once: true });
      try {
        if (signal?.aborted) failure(409, '扫码操作已结束，请重新生成');
        const result = await neteaseService.requestQr('key');
        const key = result?.body?.data?.unikey;
        if (!key || typeof key !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(key))
          failure(502, '二维码暂时无法生成，请稍后重试');
        entry.key = key;
        const image = await QRCode.toDataURL(
          `https://music.163.com/login?codekey=${encodeURIComponent(key)}`,
        );
        if (closed || pending.get(userId) !== entry || entry.expiresAt <= now())
          failure(409, '扫码操作已结束，请重新生成');
        return {
          success: true,
          ticket: entry.ticket,
          qrImage: image,
          expiresAt: entry.expiresAt,
          state: 'waiting',
        };
      } catch (error) {
        discard(userId, entry);
        if (error.qrError) throw error;
        failure(502, '二维码暂时无法生成，请稍后重试');
      } finally {
        signal?.removeEventListener('abort', abort);
      }
    },
    async check(userId, sessionId, ticket, authorize = async () => true, signal) {
      const entry = current(userId, sessionId, ticket);
      if (!entry.key || entry.busy || now() - entry.lastPoll < 2500)
        failure(429, '扫码状态查询过于频繁，请稍后再试');
      entry.busy = true;
      entry.lastPoll = now();
      const abort = () => {
        discard(userId, entry);
      };
      signal?.addEventListener('abort', abort, { once: true });
      try {
        if (signal?.aborted) {
          abort();
          failure(410, '扫码操作已取消');
        }
        const result = await neteaseService.requestQr('check', entry.key);
        if (closed || signal?.aborted || pending.get(userId) !== entry || entry.expiresAt <= now())
          failure(410, '二维码已过期或已取消');
        if (!(await authorize())) {
          discard(userId, entry);
          failure(403, '网站会话已失效，请重新登录');
        }
        if (closed || pending.get(userId) !== entry || entry.expiresAt <= now())
          failure(410, '二维码已过期或已取消');
        const code = result?.body?.code;
        if (code === 801 || code === 802)
          return { success: true, state: code === 801 ? 'waiting' : 'confirming' };
        discard(userId, entry);
        if (code === 800) return { success: true, state: 'expired' };
        if (code !== 803) failure(502, '扫码验证暂时不可用，请重新生成二维码');
        neteaseService.acceptQrCookies(userId, result.cookie);
        return { success: true, state: 'connected' };
      } catch (error) {
        discard(userId, entry);
        if (error.qrError) throw error;
        failure(502, '扫码验证暂时不可用，请重新生成二维码');
      } finally {
        entry.busy = false;
        signal?.removeEventListener('abort', abort);
      }
    },
    cancel(userId, sessionId, ticket) {
      available();
      const entry = pending.get(userId);
      if (entry && entry.owner === ownerHash(sessionId) && entry.ticket === ticket)
        discard(userId, entry);
      return { success: true };
    },
    logout(userId) {
      available();
      discard(userId);
      neteaseService.logoutQr(userId);
      return { success: true };
    },
    forgetUser(userId) {
      discard(userId);
      // 加密行由外键级联删除，演示模式下还要释放内存里的凭据。
      if (enabled && auth.storage === 'memory') neteaseService.logoutQr(userId);
    },
    close() {
      closed = true;
      for (const id of pending.keys()) discard(id);
    },
  };
}
module.exports = { createNeteaseQrService };
