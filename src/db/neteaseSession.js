const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');

function initializeNeteaseSessionSchema(db) {
  // 旧版 netease_session 没有归属信息，不能将它分配给任何成员。
  db.exec(`CREATE TABLE IF NOT EXISTS user_netease_sessions (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    ciphertext TEXT NOT NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
}

function createNeteaseSessionStore(db, auth) {
  if (auth.storage === 'memory') {
    db.exec('DELETE FROM user_netease_sessions');
    const sessions = new Map();
    return {
      read: (id) => sessions.get(id),
      decode: (_id, cookie) => cookie,
      save: (id, cookie) => sessions.set(id, { ...cookie }),
      clear: (id) => sessions.delete(id),
      invalidate: (id, version) => sessions.get(id) === version && sessions.delete(id),
      close: () => sessions.clear(),
    };
  }
  const key = Buffer.from(auth.encryptionKey || '', 'base64');
  if (key.length !== 32 || key.toString('base64') !== auth.encryptionKey)
    throw new Error('网易云登录态加密密钥未配置或无效');
  const aad = (id) => Buffer.from(`omc:netease:session:v2:${id}`);
  const lookup = db.prepare('SELECT ciphertext FROM user_netease_sessions WHERE user_id=?').pluck();
  const remove = db.prepare('DELETE FROM user_netease_sessions WHERE user_id=?');
  const invalidate = db.prepare(
    'DELETE FROM user_netease_sessions WHERE user_id=? AND ciphertext=?',
  );
  const write = db.prepare(
    `INSERT INTO user_netease_sessions(user_id,ciphertext) VALUES(?,?)
     ON CONFLICT(user_id) DO UPDATE SET ciphertext=excluded.ciphertext,updated_at=CURRENT_TIMESTAMP`,
  );
  return {
    read: (id) => lookup.get(id),
    decode(id, ciphertext) {
      const [iv, tag, body] = ciphertext.split('.').map((value) => Buffer.from(value, 'base64'));
      const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
      decipher.setAAD(aad(id));
      decipher.setAuthTag(tag);
      return JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8'));
    },
    save(id, cookie) {
      const iv = randomBytes(12),
        cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(aad(id));
      const body = Buffer.concat([cipher.update(JSON.stringify(cookie), 'utf8'), cipher.final()]);
      const value = [iv, cipher.getAuthTag(), body]
        .map((part) => part.toString('base64'))
        .join('.');
      write.run(id, value);
    },
    clear: (id) => remove.run(id),
    invalidate: (id, version) => invalidate.run(id, version).changes === 1,
  };
}
module.exports = { initializeNeteaseSessionSchema, createNeteaseSessionStore };
