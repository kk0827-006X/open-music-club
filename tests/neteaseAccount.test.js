const { it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createNeteaseAuthConfig } = require('../src/config/netease');
const { createNeteaseService } = require('../src/services/netease.service');
const { createDatabase, initializeSchema } = require('../src/db/database');
const { createNeteaseSessionStore } = require('../src/db/neteaseSession');
const auth = { mode: 'qrcode', storage: 'memory' };

async function withAccounts(run, search) {
  const db = createDatabase(':memory:');
  initializeSchema(db);
  const service = createNeteaseService({
    auth,
    runtimeCredentials: { anonymousToken: 'anonymous', deviceId: 'runtime-device' },
    requestClient: async () => {},
    modules: { search },
  });
  service.configureQrStore(createNeteaseSessionStore(db, auth));
  try {
    await run(service);
  } finally {
    await service.close();
    db.close();
  }
}

it('默认匿名，拒绝旧共享手机号模式且错误不回显输入', () => {
  const secrets = { NETEASE_PHONE: '13800000000', NETEASE_PASSWORD: 'isolated-only-secret' };
  assert.deepEqual(createNeteaseAuthConfig(secrets), { mode: 'anonymous' });
  for (const mode of ['invalid-secret', 'phone']) {
    assert.throws(
      () => createNeteaseAuthConfig({ ...secrets, NETEASE_AUTH_MODE: mode }),
      (error) => {
        assert.doesNotMatch(error.message, /13800000000|isolated-only|invalid-secret/);
        return true;
      },
    );
  }
});

it('并发请求分别使用个人或游客身份，不接受客户端Cookie，不回传凭据', async () => {
  const requests = [];
  await withAccounts(
    async (service) => {
      service.acceptQrCookies(1, ['MUSIC_U=one; HttpOnly', '__csrf=csrf-one', 'MUSIC_A=unused']);
      service.acceptQrCookies(2, ['MUSIC_U=two; HttpOnly']);
      const responses = await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          service.call('search', { keywords: 'test', cookie: 'attacker-cookie' }, (index % 3) + 1),
        ),
      );
      for (let i = 0; i < 12; i++) {
        assert.deepEqual(requests[i].cookie, {
          deviceId: 'runtime-device',
          ...[{ MUSIC_U: 'one', __csrf: 'csrf-one' }, { MUSIC_U: 'two' }, { MUSIC_A: 'anonymous' }][
            i % 3
          ],
        });
        assert.equal(requests[i].password, undefined);
        assert.deepEqual(responses[i], { code: 200, nested: { songs: [] } });
      }
      service.logoutQr(1);
      assert.equal(service.accountStatus(1).connected, false);
      assert.equal(service.accountStatus(2).connected, true);
      await service.call('search', {});
      assert.deepEqual(requests.at(-1).cookie, {
        deviceId: 'runtime-device',
        MUSIC_A: 'anonymous',
      });
      await service.close();
      await assert.rejects(service.call('search', {}, 2));
    },
    async (parameters) => {
      requests.push(parameters);
      await new Promise((resolve) => setImmediate(resolve));
      return {
        body: {
          code: 200,
          nested: { cookie: 'secret', MUSIC_U: 'secret', password: 'secret', songs: [] },
        },
      };
    },
  );
});

it('空凭据和过期凭据均不能覆盖已有个人连接', async () => {
  await withAccounts(async (service) => {
    service.acceptQrCookies(1, ['MUSIC_U=original']);
    for (const headers of [
      [],
      ['MUSIC_U=; Max-Age=0'],
      ['MUSIC_U=expired; Max-Age=0'],
      ['MUSIC_U=private-secret\n'],
    ]) {
      assert.throws(
        () => service.acceptQrCookies(1, headers),
        (error) => {
          assert.doesNotMatch(error.message, /private-secret|cookie|手机号/);
          return true;
        },
      );
      assert.equal(service.accountStatus(1).connected, true);
    }
    assert.throws(() => service.acceptQrCookies(undefined, ['MUSIC_U=private-secret']));
  });
});

it('匿名模式仅使用游客凭据，禁止公开登录模块，运行时失败不发起请求', async () => {
  let calls = 0;
  const options = {
    requestClient: async () => {
      calls++;
    },
    modules: {
      search: async (parameters) => ({ body: { code: 200, name: parameters.cookie.MUSIC_A } }),
    },
    runtimeCredentials: { anonymousToken: 'anon' },
  };
  const service = createNeteaseService(options);
  assert.equal((await service.call('search', {}, 1)).name, 'anon');
  for (const name of ['login', 'login_cellphone', 'login_qr_check', 'constructor'])
    await assert.rejects(service.call(name, {}), /白名单/);
  await assert.rejects(
    createNeteaseService({
      ...options,
      auth,
      initializationError: new Error('private-secret'),
    }).call('search', {}, 1),
  );
  assert.equal(calls, 0);
});

it('失效只影响本人，过期可重试一次游客请求，风控不自动重试', async () => {
  for (const code of [301, 405, 460, -462]) {
    for (const throws of [false, true]) {
      const calls = [];
      await withAccounts(
        async (service) => {
          service.acceptQrCookies(1, ['MUSIC_U=one']);
          service.acceptQrCookies(2, ['MUSIC_U=two']);
          const operation = service.call('search', {}, 1);
          if (code === 301) assert.deepEqual(await operation, { code: 200 });
          else
            await assert.rejects(operation, (error) => {
              assert.doesNotMatch(error.message, /private-secret/);
              return true;
            });
          assert.deepEqual(calls, code === 301 ? ['one', 'anonymous'] : ['one']);
          assert.equal(service.accountStatus(1).connected, false);
          assert.equal(service.accountStatus(2).connected, true);
          await service.call('search', {}, 1);
          await service.call('search', {}, 2);
          assert.deepEqual(calls.slice(-2), ['anonymous', 'two']);
        },
        async ({ cookie }) => {
          calls.push(cookie.MUSIC_U || cookie.MUSIC_A);
          if (cookie.MUSIC_U !== 'one') return { body: { code: 200 } };
          if (throws) throw Object.assign(new Error('private-secret'), { code });
          return { body: { code, message: 'private-secret' } };
        },
      );
    }
  }
});

it('私有请求线程不输出上游密码、Cookie或异常正文，固定超时并可关闭', () => {
  const entry = require.resolve('../src/services/netease-request');
  const requestModule = path.resolve(__dirname, 'fixtures/netease-private-request.js');
  const output = spawnSync(
    process.execPath,
    [
      '-e',
      `
    const assert=require('node:assert/strict');
    const {createNeteaseRequestClient}=require(${JSON.stringify(entry)});
    (async()=>{
      const client=createNeteaseRequestClient({requestModule:${JSON.stringify(requestModule)}});
      const response=await client('ok',{test:true},{});assert.equal(response.body.timeout,10000);
      await assert.rejects(client('throw',{},{}),error=>{assert.equal(error.code,460);assert.equal(error.message,'网易云请求暂时不可用');return true});
      await client.close();await assert.rejects(client('ok',{},{}));
      const timed=createNeteaseRequestClient({requestModule:${JSON.stringify(requestModule)},timeoutMs:100});
      await Promise.all([assert.rejects(timed('hang',{},{})),assert.rejects(timed('hang',{},{}))]);
      await assert.rejects(timed('ok',{},{}));await timed.close();
      const exited=createNeteaseRequestClient({requestModule:${JSON.stringify(requestModule)}});
      await assert.rejects(exited('exit',{},{}));await exited.close();
    })().catch(()=>{process.exitCode=1});
  `,
    ],
    { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  assert.equal(output.status, 0, output.stderr);
  assert.equal(output.stdout, '');
  assert.equal(output.stderr, '');
});

it('实际扫码模块不携带任一成员的凭据，不发起手机号登录', async () => {
  const calls = [];
  const service = createNeteaseService({
    auth,
    requestClient: async (uri, data, options) => {
      calls.push({ uri, options });
      return { body: { code: 200 }, cookie: [] };
    },
  });
  await service.initialize();
  assert.equal(calls.length, 0);
  await service.requestQr('key');
  await service.requestQr('check', 'isolated-key');
  assert.equal(calls.length, 2);
  for (const { uri, options } of calls) {
    assert.doesNotMatch(uri, /cellphone/);
    assert.equal(options.cookie.MUSIC_U, undefined);
  }
  await service.close();
});

it('关闭服务后异步续体不能调用模块或创建请求资源', async () => {
  let calls = 0;
  const service = createNeteaseService({
    modules: {
      search: async () => {
        calls++;
        return { body: { code: 200 } };
      },
    },
    requestClient: async () => {
      calls++;
    },
  });
  const pending = service.call('search', {});
  await service.close();
  await assert.rejects(pending);
  assert.equal(calls, 0);
});

it('游客重试仍失败时不暴露上游错误，不循环重试', async () => {
  const calls = [];
  await withAccounts(
    async (service) => {
      service.acceptQrCookies(1, ['MUSIC_U=one']);
      await assert.rejects(service.call('search', {}, 1), (error) => {
        assert.doesNotMatch(error.message, /private-secret/);
        return true;
      });
      assert.deepEqual(calls, ['one', 'anonymous']);
    },
    async ({ cookie }) => {
      calls.push(cookie.MUSIC_U || cookie.MUSIC_A);
      return { body: { code: 301, message: 'private-secret' } };
    },
  );
});
