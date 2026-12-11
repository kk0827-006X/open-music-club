const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { afterEach, beforeEach, describe, it } = require('node:test');
const bcrypt = require('bcrypt');
const express = require('express');
const request = require('supertest');
const sharp = require('sharp');
const { createApp } = require('../src/app');
const { createDatabase, initializeSchema } = require('../src/db/database');
const { createMusic } = require('../src/db/localMusic');
const { createUser } = require('../src/db/users');
const { createDanmakuService } = require('../src/services/danmaku.service');
const { createDanmakuRouter } = require('../src/routes/danmaku.routes');

const BASE = '/api/me/danmaku';
const ORIGIN = 'https://club.example.com';
const PASSWORD = 'danmaku-test-password';
const QUIET = { warn() {}, error() {}, info() {} };
const remoteSong = { source: 'netease', sourceId: '1', positionMs: 25000 };

function createWave({ frames = 800, rate = 8000, channels = 1 } = {}) {
  const alignment = channels * 2;
  const dataSize = frames * alignment;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF');
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * alignment, 28);
  wav.writeUInt16LE(alignment, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataSize, 40);
  return wav;
}

function addUser(database, nickname, passwordHash = 'test') {
  return createUser(database, {
    email: `${nickname}@example.com`,
    nickname,
    passwordHash,
    role: 'user',
    status: 'active',
    mustChangePassword: false,
  });
}

function addTrack(database, userId) {
  return createMusic(database, {
    title: '站内歌曲',
    artist: '测试歌手',
    album: null,
    originalFilename: 'song.wav',
    storedFilename: 'song.wav',
    filePath: 'music/song.wav',
    coverFilename: null,
    coverPath: null,
    coverMimeType: null,
    mimeType: 'audio/wav',
    fileSize: 44,
    durationMs: 60000,
    uploaderId: userId,
  });
}

async function csrf(agent) {
  const response = await agent.get('/api/security/csrf-token').expect(200);
  return { Origin: ORIGIN, 'X-CSRF-Token': response.body.csrfToken };
}

async function login(agent, nickname) {
  const headers = await csrf(agent);
  await agent
    .post('/api/auth/login')
    .set(headers)
    .send({ email: `${nickname}@example.com`, password: PASSWORD })
    .expect(200);
}

async function sendText(agent, fields) {
  const headers = await csrf(agent);
  return agent
    .post(BASE)
    .set(headers)
    .send({ ...remoteSong, content: '好听', ...fields });
}

async function sendMedia(agent, { fields, file, filename, contentType }) {
  const headers = await csrf(agent);
  const operation = agent.post(BASE).set(headers);
  for (const [key, value] of Object.entries({ ...remoteSong, ...fields })) {
    operation.field(key, String(value));
  }
  return operation.attach('file', file, { filename, contentType });
}

describe('播放器弹幕 API', () => {
  let directory;
  let app;
  let database;
  let storageRoot;
  let member;
  let other;

  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'omc-danmaku-'));
    storageRoot = path.join(directory, 'storage');
    app = createApp({
      databasePath: path.join(directory, 'app.sqlite'),
      sessionSecret: 'test-danmaku-session',
      neteaseService: {
        call() {
          throw new Error('不应查询网易云');
        },
      },
      localMusic: { storageRoot },
      postOffice: { config: { attachmentDirectory: path.join(directory, 'post-attachments') } },
      security: { csrfEnabled: true, publicOrigin: ORIGIN, logger: QUIET },
    });
    database = app.locals.database;
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    addUser(database, 'member', passwordHash);
    addUser(database, 'other', passwordHash);
    member = request.agent(app);
    other = request.agent(app);
    await login(member, 'member');
    await login(other, 'other');
  });

  afterEach(() => {
    if (database?.open) database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('校验登录与 CSRF，按来源和播放时间窗读取，仅发送者能撤回', async () => {
    const local = addTrack(database, 1);
    assert.equal(fs.existsSync(path.join(storageRoot, 'danmaku')), false);
    await request(app).get(BASE).query(remoteSong).expect(401);
    await member.post(BASE).set('Origin', ORIGIN).send(remoteSong).expect(403);
    const sent = await sendText(member, { content: '🎵'.repeat(60) });
    assert.equal(sent.status, 201);
    const message = sent.body.message;
    assert.deepEqual(message, {
      id: message.id,
      content: '🎵'.repeat(60),
      kind: 'text',
      nickname: 'member',
      mine: true,
      positionMs: 25000,
      mediaUrl: null,
      mediaDurationMs: 0,
    });

    const localMessage = await sendText(other, {
      source: 'local',
      sourceId: local.id,
      positionMs: 26000,
    });
    assert.equal(localMessage.status, 201);
    const window = await other
      .get(BASE)
      .query({ ...remoteSong, positionMs: 10000 })
      .expect(200);
    assert.equal(window.headers['cache-control'], 'private, no-store');
    assert.deepEqual(window.body.messages, [{ ...message, mine: false }]);
    const outside = await other
      .get(BASE)
      .query({ ...remoteSong, positionMs: 30001 })
      .expect(200);
    assert.deepEqual(outside.body.messages, []);
    const localOnly = await other
      .get(BASE)
      .query({ ...remoteSong, source: 'local' })
      .expect(200);
    assert.deepEqual(
      localOnly.body.messages.map(({ id }) => id),
      [localMessage.body.message.id],
    );

    const endpoint = `${BASE}/${message.id}`;
    await other
      .delete(endpoint)
      .set(await csrf(other))
      .expect(404);
    await member.delete(endpoint).set('Origin', ORIGIN).expect(403);
    await member
      .delete(endpoint)
      .set(await csrf(member))
      .expect(204);
    const refreshed = await other.get(BASE).query(remoteSong).expect(200);
    assert.deepEqual(refreshed.body.messages, []);
  });

  it('拒绝不存在的本地歌曲、非法播放点和不合规文本', async () => {
    await member
      .get(BASE)
      .query({ ...remoteSong, source: 'local' })
      .expect(404);
    await member
      .get(BASE)
      .query({ ...remoteSong, positionMs: ['1', '2'] })
      .expect(400);
    assert.equal((await sendText(member, { sourceId: '01' })).status, 400);
    assert.equal((await sendText(member, { positionMs: true })).status, 400);
    assert.equal((await sendText(member, { content: ' ' })).status, 400);
    assert.equal((await sendText(member, { content: '长'.repeat(61) })).status, 400);
    assert.equal((await sendText(member, { kind: 'voice' })).status, 400);
    assert.equal((await sendText(member, { kind: 'video' })).status, 400);
  });

  it('上传并读取已校验的 WAV，鉴权读取且撤回后回收物理文件', async () => {
    const wav = createWave({ frames: 12000, rate: 48000, channels: 2 });
    const sent = await sendMedia(member, {
      fields: { kind: 'voice', mediaDurationMs: 1 },
      file: wav,
      filename: 'voice.wav',
      contentType: 'audio/vnd.wave',
    });
    assert.equal(sent.status, 201);
    const media = sent.body.message;
    assert.equal(media.mediaDurationMs, 250);
    assert.equal(media.content, '');
    assert.equal(media.mediaUrl, `${BASE}/${media.id}/media`);
    const mediaDirectory = path.join(storageRoot, 'danmaku');
    assert.equal(fs.readdirSync(mediaDirectory).length, 1);

    await request(app).get(media.mediaUrl).expect(401);
    const downloaded = await other
      .get(media.mediaUrl)
      .buffer(true)
      .parse((res, done) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    assert.equal(downloaded.headers['content-type'], 'audio/wav');
    assert.equal(downloaded.headers['cache-control'], 'private, no-store');
    assert.equal(downloaded.headers['x-content-type-options'], 'nosniff');
    assert.deepEqual(downloaded.body, wav);
    await other
      .get(media.mediaUrl)
      .set('Range', 'bytes=0-43')
      .expect('Content-Range', `bytes 0-43/${wav.length}`)
      .expect(206);
    await other
      .get(media.mediaUrl)
      .set('Range', `bytes=${wav.length}-`)
      .expect('Content-Range', `bytes */${wav.length}`)
      .expect(416);

    await member
      .delete(`${BASE}/${media.id}`)
      .set(await csrf(member))
      .expect(204);
    await other.get(media.mediaUrl).expect(404);
    assert.deepEqual(fs.readdirSync(mediaDirectory), []);
    assert.equal(
      database.prepare('SELECT COUNT(*) AS count FROM danmaku_media_cleanup').get().count,
      0,
    );
  });

  it('校验 WAV 边界和实际图片格式，数据库写入失败不留下媒体文件', async () => {
    const voice = { fields: { kind: 'voice' }, filename: 'voice.wav', contentType: 'audio/wav' };
    const corrupt = createWave();
    corrupt.writeUInt32LE(corrupt.length, 40);
    const wrongPcm = createWave();
    wrongPcm.writeUInt16LE(3, 20);
    for (const file of [corrupt, wrongPcm, createWave({ frames: 60 * 8000 + 1 })]) {
      assert.equal((await sendMedia(member, { ...voice, file })).status, 400);
    }
    const image = await sharp({
      create: { width: 2, height: 2, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer();
    const imageFields = { fields: { kind: 'image' }, file: image };
    const disguised = await sendMedia(member, {
      ...imageFields,
      filename: 'fake.jpg',
      contentType: 'image/jpeg',
    });
    assert.equal(disguised.status, 400);
    const oversized = await sendMedia(member, {
      fields: { kind: 'image' },
      file: Buffer.alloc(5 * 1024 * 1024 + 1),
      filename: 'large.png',
      contentType: 'image/png',
    });
    assert.equal(oversized.status, 413);

    database.exec(`
      CREATE TRIGGER fail_danmaku_fixture BEFORE INSERT ON danmaku_messages
      BEGIN SELECT RAISE(ABORT, 'fixture-internal-only'); END;
    `);
    const failed = await sendMedia(member, {
      ...imageFields,
      filename: 'real.png',
      contentType: 'image/png',
    });
    assert.equal(failed.status, 500);
    assert.doesNotMatch(JSON.stringify(failed.body), /fixture-internal-only|storage/);
    assert.deepEqual(fs.readdirSync(path.join(storageRoot, 'danmaku')), []);
    assert.equal(
      database.prepare('SELECT COUNT(*) AS count FROM danmaku_media_cleanup').get().count,
      0,
    );
    database.exec('DROP TRIGGER fail_danmaku_fixture');

    const sent = await sendMedia(member, {
      ...imageFields,
      filename: 'real.png',
      contentType: 'image/png',
    });
    assert.equal(sent.status, 201);
    await other.get(sent.body.message.mediaUrl).expect('Content-Type', 'image/png').expect(200);
  });

  it('永久注销同时清理弹幕媒体和邮局附件，保留上传歌曲', async () => {
    const local = addTrack(database, 1);
    const sent = await sendMedia(member, {
      fields: { kind: 'voice', source: 'local', sourceId: local.id },
      file: createWave(),
      filename: 'voice.wav',
      contentType: 'audio/wav',
    });
    assert.equal(sent.status, 201);
    const attachments = path.join(directory, 'post-attachments');
    await member
      .post('/api/post/attachments')
      .set(await csrf(member))
      .attach('files', Buffer.from('隔离的邮局附件'), {
        filename: 'letter.txt',
        contentType: 'text/plain',
      })
      .expect(201);
    assert.equal(fs.readdirSync(attachments).length, 1);
    await member
      .delete('/api/me/account')
      .set(await csrf(member))
      .send({ accountId: 1, password: PASSWORD, confirmation: true })
      .expect(204);
    await other.get(sent.body.message.mediaUrl).expect(404);
    await other.get(`/api/local/music/${local.id}`).expect(200);
    assert.deepEqual(fs.readdirSync(path.join(storageRoot, 'danmaku')), []);
    assert.deepEqual(fs.readdirSync(attachments), []);
  });
});

it('重试媒体回收，保护正在写入的预约和目录之外的文件', async () => {
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'omc-danmaku-cleanup-'));
  const database = createDatabase(':memory:');
  const logs = [];
  let now = 10000;
  try {
    initializeSchema(database);
    addUser(database, 'member');
    const service = createDanmakuService({
      database,
      storageRoot,
      now: () => now,
      logger: { warn: (event) => logs.push(event) },
    });
    const message = await service.send({
      userId: 1,
      fields: { ...remoteSong, kind: 'voice' },
      file: { originalname: 'voice.wav', mimetype: 'audio/wav', buffer: createWave() },
    });
    const directory = path.join(storageRoot, 'danmaku');
    const media = path.join(directory, fs.readdirSync(directory)[0]);
    fs.unlinkSync(media);
    fs.mkdirSync(media);
    service.remove({ userId: 1, id: message.id });
    await assert.rejects(
      service.send({ userId: 1, fields: { ...remoteSong, content: '刚撤回' } }),
      (error) => error.status === 429,
    );
    assert.deepEqual(logs, [{ event: 'danmaku_media_cleanup_failed' }]);

    fs.rmdirSync(media);
    fs.writeFileSync(media, '待回收');
    const unrelated = path.join(storageRoot, 'keep.wav');
    fs.writeFileSync(unrelated, '应保留');
    const reserved = `${randomUUID()}.wav`;
    fs.writeFileSync(path.join(directory, reserved), '写入窗口内');
    const reserve = database.prepare('INSERT INTO danmaku_media_cleanup VALUES (?, ?)');
    reserve.run(reserved, now + 120000);
    reserve.run('../keep.wav', now);
    now += 60000;
    service.drainMedia();
    assert.equal(fs.existsSync(media), false);
    assert.deepEqual(fs.readdirSync(directory), [reserved]);
    assert.equal(fs.readFileSync(unrelated, 'utf8'), '应保留');

    now += 60000;
    service.drainMedia();
    assert.deepEqual(fs.readdirSync(directory), []);
    assert.deepEqual(
      database.prepare('SELECT media_name FROM danmaku_media_cleanup').pluck().all(),
      ['../keep.wav'],
    );
  } finally {
    database.close();
    fs.rmSync(storageRoot, { recursive: true, force: true });
  }
});

it('弹幕媒体达到并发上限时拒绝新上传，完成后恢复', { timeout: 5000 }, async () => {
  const allBusy = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let active = 0;
  const app = express();
  app.use((req, res, next) => {
    req.user = { id: 1 };
    next();
  });
  app.use(
    createDanmakuRouter({
      service: {
        async send() {
          if (++active === 4) allBusy.resolve();
          await finish.promise;
          active -= 1;
          return { id: 1 };
        },
      },
    }),
  );

  const submit = () =>
    request(app).post('/').field('kind', 'voice').attach('file', createWave(), {
      filename: 'synthetic.wav',
      contentType: 'audio/wav',
    });
  const pending = Promise.all(Array.from({ length: 4 }, () => submit().expect(201)));
  try {
    await allBusy.promise;
    await submit().expect(429);
    assert.equal(active, 4);
  } finally {
    finish.resolve();
    await pending;
  }
  await submit().expect(201);
});
