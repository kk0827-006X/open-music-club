const { it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcrypt');
const { createApp } = require('../src/app');
const { createUser } = require('../src/db/users');
const { createNeteaseService } = require('../src/services/netease.service');
const auth = {
  mode: 'qrcode',
  storage: 'encrypted',
  encryptionKey: Buffer.alloc(32, 17).toString('base64'),
};
async function fixture(run, check, infrastructure = {}, config = auth) {
  let keyCalls = 0;
  const upstream = [];
  const capture =
    (name) =>
    async ({ cookie }) => {
      upstream.push([name, cookie.MUSIC_U || cookie.MUSIC_A]);
      return { body: { code: 200, songs: [{ id: 42, name: '隔离用曲目' }] } };
    };
  const backend = createNeteaseService({
    auth: config,
    requestClient: async () => {},
    runtimeCredentials: { anonymousToken: 'guest' },
    modules: {
      search: capture('search'),
      songUrlV1: capture('url'),
      songDetail: capture('detail'),
    },
    qrModules: {
      key: async () => {
        keyCalls++;
        return { body: { data: { unikey: 'mock-key-' + keyCalls } } };
      },
      check:
        check ||
        (async ({ key }) => ({
          body: { code: 803, cookie: 'private-cookie' },
          cookie: ['MUSIC_U=private-cookie-' + key + '; Path=/'],
        })),
    },
  });
  const app = createApp({
    infrastructure,
    databasePath: ':memory:',
    sessionSecret: 'isolated-qr-api',
    neteaseAuth: config,
    neteaseService: backend,
    security: {
      publicOrigin: 'http://localhost',
      csrfEnabled: true,
      logger: { info() {}, warn() {}, error() {} },
    },
  });
  const db = app.locals.database,
    hash = await bcrypt.hash('Isolated-password1!', 4);
  for (const [email, role] of [
    ['admin@example.com', 'admin'],
    ['second@example.com', 'admin'],
    ['user@example.com', 'user'],
  ])
    createUser(db, {
      email,
      role,
      nickname: '隔离账号',
      passwordHash: hash,
      mustChangePassword: false,
    });
  await backend.initialize();
  const server = await new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
  const agent = () => request.agent(server);
  const post = async (client, url, body = {}) => {
    const csrf = await client.get('/api/security/csrf-token');
    return client
      .post(url)
      .set('Origin', 'http://localhost')
      .set('X-CSRF-Token', csrf.body.csrfToken)
      .send(body);
  };
  const login = async (client, email = 'admin@example.com') => {
    assert.equal(
      (await post(client, '/api/auth/login', { email, password: 'Isolated-password1!' })).status,
      200,
    );
  };
  try {
    await run({ app, db, backend, upstream, server, agent, post, login, keyCalls: () => keyCalls });
  } finally {
    app.locals.neteaseQr.close();
    await backend.close();
    await new Promise((resolve) => server.close(resolve));
    app.locals.sessionStore.stopInterval?.();
    db.close();
  }
}
it('个人扫码接口拒绝未登录请求、停用旧管理入口，不接受绕过CSRF或跨域操作', async () =>
  fixture(async (f) => {
    const anon = f.agent(),
      user = f.agent(),
      admin = f.agent();
    assert.equal((await anon.get('/api/me/netease-session/status')).status, 401);
    await f.login(user, 'user@example.com');
    assert.equal((await user.get('/api/me/netease-session/status')).status, 200);
    assert.equal((await user.get('/api/admin/netease-session/status')).status, 404);
    for (const url of ['/qr', '/qr/check', '/qr/cancel', '/logout'])
      assert.equal(
        (await f.post(anon, '/api/me/netease-session' + url, { ticket: 'fake' })).status,
        401,
      );
    await f.login(admin);
    assert.equal((await admin.post('/api/me/netease-session/qr').send({})).status, 403);
    const csrf = await admin.get('/api/security/csrf-token');
    assert.equal(
      (
        await admin
          .post('/api/me/netease-session/qr')
          .set('Origin', 'https://evil.test')
          .set('X-CSRF-Token', csrf.body.csrfToken)
          .send({})
      ).status,
      403,
    );
    assert.equal(f.keyCalls(), 0);
  }));
it('真实隔离管理API只返回二维码和状态，登录态保留后端并加密，取消与退出生效', async () =>
  fixture(async (f) => {
    const admin = f.agent();
    await f.login(admin);
    const status = await admin.get('/api/me/netease-session/status');
    assert.equal(status.status, 200);
    assert.match(status.headers['cache-control'], /no-store/);
    assert.equal(status.body.connected, false);
    const entry = await f.post(admin, '/api/me/netease-session/qr');
    assert.equal(entry.status, 200);
    assert.match(entry.body.qrImage, /^data:image\/png;base64,/);
    const connected = await f.post(admin, '/api/me/netease-session/qr/check', {
      ticket: entry.body.ticket,
    });
    assert.deepEqual(connected.body, { success: true, state: 'connected' });
    assert.doesNotMatch(JSON.stringify(connected.body), /private-cookie|MUSIC_U/);
    assert.equal((await admin.get('/api/me/netease-session/status')).body.connected, true);
    assert.doesNotMatch(
      f.db.prepare('SELECT ciphertext FROM user_netease_sessions').get().ciphertext,
      /private-cookie/,
    );
    assert.equal((await f.post(admin, '/api/me/netease-session/logout')).status, 200);
    assert.equal((await admin.get('/api/protected')).status, 200, '仅退出网易云，不退出网站账号');
    assert.equal(f.db.prepare('SELECT count(*) n FROM user_netease_sessions').get().n, 0);
    const next = await f.post(admin, '/api/me/netease-session/qr');
    await f.post(admin, '/api/me/netease-session/qr/cancel', { ticket: next.body.ticket });
    assert.equal(
      (await f.post(admin, '/api/me/netease-session/qr/check', { ticket: next.body.ticket }))
        .status,
      410,
    );
  }));
it('不同账号可并行扫码，不能轮询他人的二维码，保留生成限流', async () =>
  fixture(async (f) => {
    const a = f.agent(),
      b = f.agent();
    await f.login(a);
    await f.login(b, 'second@example.com');
    const entry = await f.post(a, '/api/me/netease-session/qr');
    assert.equal((await f.post(b, '/api/me/netease-session/qr')).status, 200);
    assert.equal(
      (await f.post(b, '/api/me/netease-session/qr/check', { ticket: entry.body.ticket })).status,
      403,
    );
    for (let i = 0; i < 3; i++)
      assert.equal((await f.post(a, '/api/me/netease-session/qr')).status, 200);
    assert.equal((await f.post(a, '/api/me/netease-session/qr')).status, 429);
    assert.equal(f.keyCalls(), 5);
  }));
it('等待中的轮询在网站退出后返回成功也不能保存或复活个人身份', async () => {
  let release;
  await fixture(
    async (f) => {
      const admin = f.agent();
      await f.login(admin);
      const entry = await f.post(admin, '/api/me/netease-session/qr');
      const pending = f.post(admin, '/api/me/netease-session/qr/check', {
        ticket: entry.body.ticket,
      });
      for (let i = 0; !release && i < 100; i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(typeof release, 'function');
      assert.equal((await f.post(admin, '/api/auth/logout')).status, 200);
      release({ body: { code: 803 }, cookie: ['MUSIC_U=late-private-cookie'] });
      assert.equal((await pending).status, 403);
      assert.equal(f.db.prepare('SELECT count(*) n FROM user_netease_sessions').get().n, 0);
      assert.equal(f.backend.accountStatus(1).connected, false);
    },
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
});

it('仅中断轮询HTTP而没有发送cancel时，迟到803也不能激活或持久化账号', async () => {
  let release;
  await fixture(
    async (f) => {
      const admin = f.agent();
      await f.login(admin);
      const entry = await f.post(admin, '/api/me/netease-session/qr');
      const csrf = await admin.get('/api/security/csrf-token');
      const closed = new Promise((resolve) =>
        f.server.on('request', (req, res) => {
          if (req.url === '/api/me/netease-session/qr/check') res.once('close', resolve);
        }),
      );
      const operation = admin
        .post('/api/me/netease-session/qr/check')
        .set('Origin', 'http://localhost')
        .set('X-CSRF-Token', csrf.body.csrfToken)
        .send({ ticket: entry.body.ticket });
      const result = operation.then(
        (response) => response,
        (error) => ({ aborted: error.code === 'ABORTED' }),
      );
      for (let i = 0; !release && i < 100; i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(typeof release, 'function');
      operation.abort();
      await closed;
      assert.equal((await result).aborted, true);
      release({ body: { code: 803 }, cookie: ['MUSIC_U=late-after-disconnect'] });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(f.db.prepare('SELECT count(*) n FROM user_netease_sessions').get().n, 0);
      assert.equal(f.backend.accountStatus(1).connected, false);
    },
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
});

it('请求在异步限流期间已中断时，不生成二维码或执行后续操作', async () => {
  const { MemoryStore } = require('express-rate-limit');
  let release;
  const stores = [];
  try {
    await fixture(
      async (f) => {
        const admin = f.agent();
        await f.login(admin);
        const csrf = await admin.get('/api/security/csrf-token');
        const closed = new Promise((resolve) =>
          f.server.on('request', (req, res) => {
            if (req.url === '/api/me/netease-session/qr') res.once('close', resolve);
          }),
        );
        const operation = admin
          .post('/api/me/netease-session/qr')
          .set('Origin', 'http://localhost')
          .set('X-CSRF-Token', csrf.body.csrfToken)
          .send({});
        const result = operation.then(
          (response) => response,
          (error) => ({ aborted: error.code === 'ABORTED' }),
        );
        for (let i = 0; !release && i < 100; i++)
          await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(typeof release, 'function');
        operation.abort();
        await closed;
        assert.equal((await result).aborted, true);
        release();
        for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
        assert.equal(f.keyCalls(), 0);
      },
      undefined,
      {
        createRateLimitStore: (scope) => {
          const store = new MemoryStore();
          stores.push(store);
          if (scope === 'neteaseQrStart') {
            const increment = store.increment.bind(store);
            store.increment = async (key) => {
              await new Promise((resolve) => {
                release = resolve;
              });
              return increment(key);
            };
          }
          return store;
        },
      },
    );
  } finally {
    release?.();
    stores.forEach((store) => store.shutdown());
  }
});

it('成员和管理员的登录、搜索、播放、曲库与退出隔离，同一成员多设备保留连接', async () =>
  fixture(async (f) => {
    const a = f.agent(),
      b = f.agent(),
      phone = f.agent();
    const base = '/api/me/netease-session';
    const status = async (client) => (await client.get(base + '/status?userId=1')).body.connected;
    await f.login(a);
    await f.login(b, 'user@example.com');
    await f.login(phone, 'user@example.com');
    const first = await f.post(a, base + '/qr');
    const second = await f.post(b, base + '/qr', { userId: 1 });
    const confirm = (client, entry) =>
      f.post(client, base + '/qr/check', { ticket: entry.body.ticket, userId: 1 });
    assert.equal((await confirm(phone, second)).status, 403);
    assert.equal((await confirm(b, first)).status, 403);
    await f.post(b, base + '/qr/cancel', { ticket: first.body.ticket });
    assert.equal((await confirm(a, first)).body.state, 'connected');
    assert.equal(await status(b), false);
    const search = (client) =>
      client.get('/api/netease/search?keywords=test&userId=1&cookie=spoof');
    assert.equal((await search(b)).status, 200);
    assert.equal((await confirm(b, second)).body.state, 'connected');
    assert.equal(await status(phone), true);
    assert.equal((await f.post(b, '/api/auth/logout')).status, 200);
    await f.login(b, 'user@example.com');
    assert.equal(await status(b), true);
    const result = await search(a);
    assert.match(result.headers['cache-control'], /no-store/);
    assert.equal((await phone.get('/api/netease/song/url/v1?id=42&userId=1')).status, 200);
    const token = (await b.get('/api/security/csrf-token')).body.csrfToken;
    assert.equal(
      (
        await b
          .put('/api/me/likes/netease/42')
          .set('Origin', 'http://localhost')
          .set('X-CSRF-Token', token)
          .send({})
      ).status,
      200,
    );
    assert.equal((await b.get('/api/me/likes')).body.tracks[0].title, '隔离用曲目');
    await f.post(phone, base + '/logout', { userId: 1 });
    assert.equal(await status(b), false);
    assert.equal(await status(a), true);
    await search(b);
    await search(a);
    const one = 'private-cookie-mock-key-1',
      two = 'private-cookie-mock-key-2';
    assert.deepEqual(f.upstream, [
      ['search', 'guest'],
      ['search', one],
      ['url', two],
      ['detail', two],
      ['detail', two],
      ['search', 'guest'],
      ['search', one],
    ]);
  }));

it('永久注销清理本人的凭据和进行中的扫码，其他成员不受影响', async () => {
  for (const config of [auth, { mode: 'qrcode', storage: 'memory' }]) {
    await fixture(
      async (f) => {
        const member = f.agent();
        await f.login(member, 'user@example.com');
        f.backend.acceptQrCookies(1, ['MUSIC_U=other']);
        f.backend.acceptQrCookies(3, ['MUSIC_U=member']);
        const entry = await f.post(member, '/api/me/netease-session/qr');
        assert.equal(entry.status, 200);
        const token = (await member.get('/api/security/csrf-token')).body.csrfToken;
        await member
          .delete('/api/me/account')
          .set('Origin', 'http://localhost')
          .set('X-CSRF-Token', token)
          .send({ accountId: 3, password: 'Isolated-password1!', confirmation: true })
          .expect(204);
        assert.equal(f.backend.accountStatus(3).connected, false);
        assert.equal(f.backend.accountStatus(1).connected, true);
        await assert.rejects(
          f.app.locals.neteaseQr.check(3, 'other', entry.body.ticket),
          (error) => error.status === 410,
        );
      },
      undefined,
      {},
      config,
    );
  }
});
