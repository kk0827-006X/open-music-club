const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const sharp = require('sharp');

const { createPostOfficeConfig } = require('../src/config/postOffice');
const { deleteAccountData } = require('../src/db/accountClosure');
const { createDatabase, initializeSchema } = require('../src/db/database');
const { createUser } = require('../src/db/users');
const { createAttachmentStore } = require('../src/services/postOfficeAttachments.service');

const now = 100_000_000;
const textFile = (originalname) => ({
  originalname,
  mimetype: 'text/plain',
  buffer: Buffer.from('附件内容'),
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omc-post-attachment-test-'));
  const database = createDatabase(':memory:');
  initializeSchema(database);
  const directory = path.join(root, 'attachments');
  const config = createPostOfficeConfig({ attachmentDirectory: directory });
  const warnings = [];
  const store = createAttachmentStore({
    database,
    config,
    clock: () => now,
    logger: { warn: (event) => warnings.push(event) },
  });
  const users = ['sender', 'recipient'].map((name) =>
    createUser(database, {
      email: `${name}@example.test`,
      nickname: name,
      passwordHash: 'isolated-test-hash',
      status: 'active',
      mustChangePassword: false,
    }),
  );
  t.after(() => {
    database.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { database, directory, store, warnings, sender: users[0], recipient: users[1] };
}

function createLetter(database, sender, recipient, status = 'draft') {
  return Number(
    database
      .prepare(
        `INSERT INTO post_letters (sender_id, recipient_id, status, deliver_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(sender.id, recipient.id, status, now, now, now).lastInsertRowid,
  );
}

test('附件同时校验扩展名、签名和图片结构，批次失败时不写文件', async (t) => {
  const { store, sender, directory, database } = fixture(t);
  const png = await sharp({
    create: { width: 1, height: 1, channels: 3, background: 'white' },
  })
    .png()
    .toBuffer();
  const invalidFiles = [
    { originalname: '改名.txt', mimetype: 'image/png', buffer: png },
    { originalname: '截断.png', mimetype: 'image/png', buffer: png.subarray(0, 8) },
    {
      originalname: '假文档.docx',
      mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: Buffer.from('504b0304', 'hex'),
    },
    {
      originalname: '假文档.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
    },
    { ...textFile('二进制.txt'), buffer: Buffer.from([0xff, 0xfe, 0xfd, 0xfc]) },
  ];
  for (const file of invalidFiles) {
    await assert.rejects(() => store.save(sender, [textFile('保留原样.txt'), file]), {
      status: 400,
    });
  }
  assert.equal(fs.existsSync(directory), false);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM post_attachments').get().count, 0);
  const result = await store.save(sender, [
    { originalname: '明信片.PNG', mimetype: 'image/png', buffer: png },
    textFile('短笺.txt'),
  ]);
  assert.deepEqual(
    result.attachments.map(({ name }) => name),
    ['明信片.PNG', '短笺.txt'],
  );
});

test('第二个附件写库失败时，整个上传批次的文件和数据一起清理', async (t) => {
  const { database, directory, sender, store } = fixture(t);
  database.exec(`
    CREATE TRIGGER reject_fixture_file BEFORE INSERT ON post_attachments
    WHEN NEW.original_name = '写库失败.txt'
    BEGIN SELECT RAISE(ABORT, '模拟附件写库失败'); END
  `);
  await assert.rejects(
    () => store.save(sender, [textFile('已落盘.txt'), textFile('写库失败.txt')]),
    /模拟附件写库失败/,
  );
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM post_attachments').get().count, 0);
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('新附件归属不合法或事务回滚时，草稿原附件可继续下载', async (t) => {
  const { database, sender, recipient, store } = fixture(t);
  const letterId = createLetter(database, sender, recipient);
  const [{ id: originalId }] = (await store.save(sender, [textFile('旧附件.txt')])).attachments;
  const [{ id: otherId }] = (await store.save(recipient, [textFile('他人附件.txt')])).attachments;
  store.syncLetterAttachments(sender, letterId, [originalId]);
  const original = store.getForDownload(sender, originalId);

  assert.throws(() => store.syncLetterAttachments(sender, letterId, [otherId]), { status: 400 });
  const abort = database.transaction(() => {
    store.syncLetterAttachments(sender, letterId, []);
    store.flushCleanup();
    throw new Error('模拟事务回滚');
  });
  assert.throws(() => abort(), /模拟事务回滚/);
  assert.equal(store.getForDownload(sender, originalId).letter_id, letterId);
  assert.equal(fs.existsSync(store.filePathOf(original)), true);
});

test('草稿收件人无法下载附件，已投递信件在收件人删除后仍允许寄件人下载', async (t) => {
  const { database, sender, recipient, store } = fixture(t);
  const letterId = createLetter(database, sender, recipient);
  const [{ id }] = (await store.save(sender, [textFile('私信附件.txt')])).attachments;
  store.syncLetterAttachments(sender, letterId, [id]);

  assert.throws(() => store.getForDownload(recipient, id), { status: 404 });
  database.prepare("UPDATE post_letters SET status = 'delivered' WHERE id = ?").run(letterId);
  assert.equal(store.getForDownload(recipient, id).id, id);
  database.prepare('UPDATE post_letters SET deleted_at = ? WHERE id = ?').run(now, letterId);
  assert.throws(() => store.getForDownload(recipient, id), { status: 404 });
  assert.equal(store.getForDownload(sender, id).id, id);
});

test('注销级联生成文件清理任务，删除失败保留任务并可重试', async (t) => {
  const { database, sender, recipient, store, warnings } = fixture(t);
  const letterId = createLetter(database, sender, recipient);
  const [{ id }] = (await store.save(sender, [textFile('待清理附件.txt')])).attachments;
  store.syncLetterAttachments(sender, letterId, [id]);
  const row = store.getForDownload(sender, id);
  const filePath = store.filePathOf(row);
  const queue = () =>
    database.prepare('SELECT stored_name FROM post_attachment_file_cleanup').all();

  assert.throws(() =>
    database.transaction(() => {
      deleteAccountData(database, recipient);
      throw new Error('模拟注销回滚');
    })(),
  );
  assert.deepEqual(queue(), []);
  assert.equal(fs.existsSync(filePath), true);

  database.transaction(() => deleteAccountData(database, recipient))();
  assert.deepEqual(queue(), [{ stored_name: row.stored_name }]);
  fs.unlinkSync(filePath);
  fs.mkdirSync(filePath);
  store.flushCleanup();
  assert.deepEqual(queue(), [{ stored_name: row.stored_name }]);
  assert.ok(warnings.some((event) => event.event === 'post_attachment_file_cleanup_failed'));
  assert.equal(JSON.stringify(warnings).includes(filePath), false);

  fs.rmdirSync(filePath);
  store.flushCleanup();
  assert.deepEqual(queue(), []);
});

test('同一次清理跨过首批失败任务并继续处理后续附件', (t) => {
  const { database, directory, store } = fixture(t);
  fs.mkdirSync(directory, { recursive: true });
  const stuck = '00000000-0000-4000-8000-000000000000.txt';
  fs.mkdirSync(path.join(directory, stuck));
  const enqueue = database.prepare(
    'INSERT INTO post_attachment_file_cleanup (stored_name) VALUES (?)',
  );
  enqueue.run(stuck);
  for (let index = 1; index <= 105; index += 1) {
    const name = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}.txt`;
    fs.writeFileSync(path.join(directory, name), '待清理');
    enqueue.run(name);
  }
  store.flushCleanup();
  assert.deepEqual(fs.readdirSync(directory), [stuck]);
  assert.deepEqual(database.prepare('SELECT stored_name FROM post_attachment_file_cleanup').all(), [
    { stored_name: stuck },
  ]);
});

test('未绑定附件累计数量按用户限制，移除一项后可继续上传', async (t) => {
  const { sender, recipient, store } = fixture(t);
  const files = [textFile('一.txt'), textFile('二.txt'), textFile('三.txt')];
  const uploaded = await store.save(sender, files);
  await store.save(sender, files);
  await store.save(sender, files);
  await assert.rejects(() => store.save(sender, [textFile('超限.txt')]), { status: 429 });
  assert.equal((await store.save(recipient, files)).attachments.length, files.length);
  store.removePending(sender, uploaded.attachments[0].id);
  assert.equal((await store.save(sender, [textFile('新附件.txt')])).attachments.length, 1);
});
