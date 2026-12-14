const assert = require('node:assert/strict');
const { it } = require('node:test');
const request = require('supertest');
const bcrypt = require('bcrypt');
const { createApp } = require('../src/app');
const { createUser } = require('../src/db/users');
const { initializeSchema } = require('../src/db/database');
const { seedFingerprints } = require('../src/db/fingerprint');
const seed = require('../src/db/seeds/fingerprint-seed.json');

const origin = 'https://music.example.com';
const path = '/api/fingerprint';
async function setup(t, limit = 30) {
  const app = createApp({
    databasePath: ':memory:',
    sessionSecret: 'fingerprint-isolated-secret',
    security: {
      publicOrigin: origin,
      csrfEnabled: true,
      rateLimitEnabled: true,
      rateLimits: { fingerprint: { limit } },
      logger: { info() {}, warn() {}, error() {} },
    },
  });
  const db = app.locals.database;
  t.after(() => {
    db.close();
    app.locals.sessionStore.stopInterval?.();
  });
  const email = 'member@example.com',
    password = 'test-password';
  createUser(db, {
    email,
    nickname: '隔离成员',
    passwordHash: await bcrypt.hash(password, 4),
    role: 'user',
    status: 'active',
    mustChangePassword: false,
  });
  const agent = request.agent(app);
  const token = async () =>
    (await agent.get('/api/security/csrf-token').expect(200)).body.csrfToken;
  const loginToken = await token();
  await agent
    .post('/api/auth/login')
    .set('Origin', origin)
    .set('X-CSRF-Token', loginToken)
    .send({ email, password })
    .expect(200);
  const csrf = await token();
  const match = (body) =>
    agent
      .post(path + '/match')
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .type('json')
      .send(body);
  return { app, db, agent, match };
}

it('识曲接口鉴权、CSRF、限流、无缓存，拒绝畸形请求且不回显内部数据', async (t) => {
  const { app, db, agent, match } = await setup(t, 7);
  await request(app)
    .get(path + '/library')
    .expect(401);
  await agent
    .post(path + '/match')
    .send({ hashes: [1, 0] })
    .expect(403);
  const bad = await match('{"private":').expect(400);
  assert.doesNotMatch(bad.text, /private|stack|sqlite/i);
  for (const body of [
    { hashes: [1] },
    { hashes: [-1, 0] },
    { hashes: [1, 900] },
    { hashes: Array(6002).fill(1) },
    { hashes: [], chroma: { data: Array(1320).fill(0) } },
    { hashes: [], chroma: { data: Array(120).fill('0') } },
  ])
    await match(body).expect(400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM fingerprint_songs').get().n, 0);
  await agent
    .get(path + '/library')
    .expect('Cache-Control', 'no-store')
    .expect(200);
  await match({ hashes: [1, 0] }).expect(429);
});

it('两首种子曲幂等导入、指纹定位、零命中后旋律回退，查询不落库', async (t) => {
  const { db, agent, match } = await setup(t);
  const { body } = await agent.get(path + '/library').expect(200);
  assert.equal(body.songs, 2);
  assert.equal(body.hashes, 47037);
  assert.deepEqual(
    body.list.map((item) => item.title).sort(),
    seed.map((song) => song.title).sort(),
  );
  initializeSchema(db);
  seedFingerprints(db);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM fingerprint_hashes').get().n, 47037);
  const before = db.prepare('SELECT total_changes() n').get().n;
  for (const song of seed) {
    const hashes = [];
    for (let i = 0; i < song.hashes.length; i += 2) {
      const frame = song.hashes[i + 1] - 2000;
      if (frame >= 0 && frame < 430) hashes.push(song.hashes[i], frame);
    }
    const result = (await match({ hashes }).expect(200)).body;
    assert.equal(result.channel, 'fingerprint');
    assert.equal(result.best.title, song.title);
    assert.ok(Math.abs(result.best.offsetSec - (2000 * 256) / 11025) < 0.1);
    const data = song.chroma.data.slice(250 * 12, 304 * 12);
    const fallback = (await match({ hashes: [1, 0], chroma: { data } }).expect(200)).body;
    assert.equal(fallback.channel, 'melody');
    assert.equal(fallback.best.title, song.title);
  }
  for (const hashes of [[1, 0], Array(30).fill([seed[0].hashes[0], 0]).flat()]) {
    const empty = (await match({ hashes, chroma: { data: Array(120).fill(0) } }).expect(200)).body;
    assert.equal(empty.accepted, false);
    assert.equal(empty.best, null);
  }
  assert.equal(db.prepare('SELECT total_changes() n').get().n, before);
});

it('种子写入中途失败时事务完整回滚', async (t) => {
  const { db } = await setup(t);
  db.exec(
    "CREATE TRIGGER stop_seed BEFORE INSERT ON fingerprint_chroma BEGIN SELECT RAISE(ABORT,'fixture'); END",
  );
  assert.throws(() => seedFingerprints(db), /fixture/);
  for (const table of ['fingerprint_songs', 'fingerprint_chroma', 'fingerprint_hashes'])
    assert.equal(db.prepare('SELECT COUNT(*) n FROM ' + table).get().n, 0);
});

it('前端合成音频可提取稳定指纹与有界旋律帧，静音不生成指纹', async () => {
  const { fingerprintMono, chromaFrames, SAMPLE_RATE } =
    await import('../frontend/src/features/player/lab/fingerprint/fingerprint.ts');
  const samples = Float32Array.from(
    { length: 5 * SAMPLE_RATE },
    (_, i) => Math.sin(i * 0.17) * Math.exp(-(i % 3000) / 800),
  );
  const hashes = fingerprintMono(samples);
  assert.ok(hashes.length > 20);
  assert.deepEqual(hashes, fingerprintMono(samples));
  assert.deepEqual(fingerprintMono(new Float32Array(SAMPLE_RATE)), []);
  const { data } = chromaFrames(samples);
  assert.equal(data.length % 12, 0);
  assert.ok(data.length >= 120 && data.every((v) => v >= 0 && v <= 1));
});
