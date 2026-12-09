// 乐笺邮局数据访问层：只做参数化 SQL 与字段映射，不包含权限判断。
// 统一可见性条件集中在本文件顶部，收件箱、未读数、墙上信件、检索共用同一份，
// 避免出现“列表能看到、红点却不算”的口径不一致。
const { CONFIG_KEYS } = require('../config/postOffice');

// 到期预约仍保持 scheduled，在同一套规则中与即时送达的信件处理。
const DELIVERED_STATUSES = ['scheduled', 'delivered', 'read'];
const DELIVERED = `l.deliver_at <= ?
  AND l.status IN (${DELIVERED_STATUSES.map((status) => `'${status}'`).join(', ')})`;
const RECIPIENT_VISIBLE = `l.recipient_id = ? AND ${DELIVERED} AND l.deleted_at IS NULL`;
const PARTICIPANT_VISIBLE = `((l.sender_id = ? AND l.status <> 'hidden') OR (${RECIPIENT_VISIBLE}))`;

function isVisibleToRecipient(row, now) {
  return (
    DELIVERED_STATUSES.includes(row.status) &&
    row.deliver_at !== null &&
    row.deliver_at <= now &&
    row.deleted_at === null
  );
}

// 发件箱的“展示状态”：定时信到点后没有任何定时任务去改写 status，
// 因此筛选与计数必须用同一个派生表达式，否则会出现
// “列表显示已送达、按已送达筛选却找不到”的口径分裂。
const OUTBOX_STATUS = `(CASE
    WHEN l.status = 'scheduled' AND l.deliver_at IS NOT NULL AND l.deliver_at <= ?
      THEN 'delivered'
    ELSE l.status
  END)`;

const LETTER_COLUMNS = `l.*, s.nickname AS sender_nickname, r.nickname AS recipient_nickname`;

const LETTER_JOINS = `FROM post_letters l
  JOIN users s ON s.id = l.sender_id
  JOIN users r ON r.id = l.recipient_id`;

function findLetter(database, id) {
  return database.prepare(`SELECT ${LETTER_COLUMNS} ${LETTER_JOINS} WHERE l.id = ?`).get(id);
}

function createLetter(database, values) {
  const result = database
    .prepare(
      `INSERT INTO post_letters (
        sender_id, recipient_id, parent_id, root_id,
        track_key, track_title, track_artist, note,
        stationery_id, stamp_id, anon_name, recipient_alias, deliver_at, read_at,
        status, pub_sender_ok, pub_recipient_ok, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      values.senderId,
      values.recipientId,
      values.parentId ?? null,
      values.rootId ?? null,
      values.trackKey ?? null,
      values.trackTitle ?? null,
      values.trackArtist ?? null,
      values.note ?? '',
      values.stationeryId ?? null,
      values.stampId ?? null,
      values.anonName ?? null,
      values.recipientAlias ?? null,
      values.deliverAt ?? null,
      values.readAt ?? null,
      values.status,
      values.pubSenderOk ? 1 : 0,
      values.pubRecipientOk ? 1 : 0,
      values.createdAt,
      values.updatedAt,
    );
  return findLetter(database, result.lastInsertRowid);
}

const LETTER_UPDATE_COLUMNS = Object.freeze({
  recipientId: 'recipient_id',
  parentId: 'parent_id',
  rootId: 'root_id',
  trackKey: 'track_key',
  trackTitle: 'track_title',
  trackArtist: 'track_artist',
  note: 'note',
  stationeryId: 'stationery_id',
  stampId: 'stamp_id',
  anonName: 'anon_name',
  deliverAt: 'deliver_at',
  readAt: 'read_at',
  status: 'status',
  pubSenderOk: 'pub_sender_ok',
  pubRecipientOk: 'pub_recipient_ok',
  deletedAt: 'deleted_at',
  updatedAt: 'updated_at',
});

function updateLetter(database, id, changes) {
  const assignments = [];
  const parameters = [];
  for (const [key, column] of Object.entries(LETTER_UPDATE_COLUMNS)) {
    if (!Object.prototype.hasOwnProperty.call(changes, key)) continue;
    assignments.push(`${column} = ?`);
    const value = changes[key];
    parameters.push(key === 'pubSenderOk' || key === 'pubRecipientOk' ? (value ? 1 : 0) : value);
  }
  if (assignments.length === 0) return findLetter(database, id);
  parameters.push(id);
  database
    .prepare(`UPDATE post_letters SET ${assignments.join(', ')} WHERE id = ?`)
    .run(...parameters);
  return findLetter(database, id);
}

function deleteLetter(database, id) {
  return database.prepare('DELETE FROM post_letters WHERE id = ?').run(id).changes > 0;
}

function cursorClause(column, cursor, conditions, parameters) {
  if (!cursor) return;
  conditions.push(`(${column} < ? OR (${column} = ? AND l.id < ?))`);
  parameters.push(cursor.sortAt, cursor.sortAt, cursor.id);
}

function listInbox(database, userId, options = {}) {
  const { now = Date.now(), limit = 20, cursor = null } = options;
  const conditions = [RECIPIENT_VISIBLE];
  const parameters = [userId, now];
  if (options.unreadOnly) conditions.push('l.read_at IS NULL');
  if (options.penPalId) {
    conditions.push('l.sender_id = ? AND l.anon_name IS NULL');
    parameters.push(options.penPalId);
  }
  if (options.source === 'local' || options.source === 'netease') {
    conditions.push('l.track_key LIKE ?');
    parameters.push(`${options.source}:%`);
  }
  cursorClause('l.deliver_at', cursor, conditions, parameters);
  parameters.push(limit);
  return database
    .prepare(
      `SELECT ${LETTER_COLUMNS} ${LETTER_JOINS}
       WHERE ${conditions.join(' AND ')}
       ORDER BY l.deliver_at DESC, l.id DESC
       LIMIT ?`,
    )
    .all(...parameters);
}

function countInboxUnread(database, userId, now = Date.now()) {
  return database
    .prepare(
      `SELECT COUNT(*) AS count ${LETTER_JOINS}
       WHERE ${RECIPIENT_VISIBLE} AND l.read_at IS NULL`,
    )
    .get(userId, now).count;
}

function listOutbox(database, userId, options = {}) {
  const { limit = 20, cursor = null, now = Date.now() } = options;
  const conditions = ['l.sender_id = ?'];
  const parameters = [userId];
  if (options.status) {
    conditions.push(`${OUTBOX_STATUS} = ?`);
    parameters.push(now, options.status);
  }
  cursorClause('l.created_at', cursor, conditions, parameters);
  parameters.push(limit);
  return database
    .prepare(
      `SELECT ${LETTER_COLUMNS} ${LETTER_JOINS}
       WHERE ${conditions.join(' AND ')}
       ORDER BY l.created_at DESC, l.id DESC
       LIMIT ?`,
    )
    .all(...parameters);
}

function countOutboxByStatus(database, userId, now = Date.now()) {
  const rows = database
    .prepare(
      `SELECT ${OUTBOX_STATUS} AS status, COUNT(*) AS count
       FROM post_letters l
       WHERE l.sender_id = ?
       GROUP BY status`,
    )
    .all(now, userId);
  return Object.fromEntries(rows.map((row) => [row.status, row.count]));
}

function listThread(database, rootId, userId, now) {
  return database
    .prepare(
      `SELECT ${LETTER_COLUMNS} ${LETTER_JOINS}
       WHERE COALESCE(l.root_id, l.id) = ? AND ${PARTICIPANT_VISIBLE}
       ORDER BY l.created_at ASC, l.id ASC`,
    )
    .all(rootId, userId, userId, now);
}

// 按浏览者实际可见的信件批量计数，草稿或在途信不会改变对方看到的长卷长度。
function threadLengths(database, rootIds, userId, now) {
  const unique = [...new Set(rootIds)];
  if (unique.length === 0) return new Map();
  const placeholders = unique.map(() => '?').join(',');
  const rows = database
    .prepare(
      `SELECT COALESCE(l.root_id, l.id) AS root, COUNT(*) AS count
       FROM post_letters l
       WHERE COALESCE(l.root_id, l.id) IN (${placeholders}) AND ${PARTICIPANT_VISIBLE}
       GROUP BY COALESCE(l.root_id, l.id)`,
    )
    .all(...unique, userId, userId, now);
  return new Map(rows.map((row) => [row.root, row.count]));
}

// 寄件人的第一次送达时间，用于派生“首日封”邮戳。
function firstDeliveries(database, senderIds, now) {
  const unique = [...new Set(senderIds)];
  if (unique.length === 0) return new Map();
  const placeholders = unique.map(() => '?').join(',');
  const rows = database
    .prepare(
      `SELECT l.sender_id, MIN(l.deliver_at) AS first_at
       FROM post_letters l
       WHERE l.sender_id IN (${placeholders}) AND ${DELIVERED}
       GROUP BY l.sender_id`,
    )
    .all(...unique, now);
  return new Map(rows.map((row) => [row.sender_id, row.first_at]));
}

// 航线只统计已送达、可公开给当前笔友身份的往来。
function listLettersBetween(database, viewerId, otherId, now) {
  return database
    .prepare(
      `SELECT ${LETTER_COLUMNS} ${LETTER_JOINS}
       WHERE ${DELIVERED}
         AND ((l.sender_id = ? AND l.recipient_id = ? AND l.recipient_alias IS NULL)
           OR (l.sender_id = ? AND l.recipient_id = ?
             AND l.deleted_at IS NULL AND l.anon_name IS NULL))
       ORDER BY l.deliver_at DESC, l.id DESC`,
    )
    .all(now, viewerId, otherId, otherId, viewerId);
}

function listPenPalsSent(database, userId, now) {
  return database
    .prepare(
      `SELECT CASE WHEN l.recipient_alias IS NULL THEN l.recipient_id END AS user_id,
              COUNT(*) AS count, MIN(l.deliver_at) AS first_at, MAX(l.deliver_at) AS last_at,
              SUM(CASE WHEN l.anon_name IS NOT NULL THEN 1 ELSE 0 END) AS anonymous_count
       ${LETTER_JOINS}
       WHERE l.sender_id = ? AND ${DELIVERED}
       GROUP BY user_id`,
    )
    .all(userId, now);
}

function listPenPalsReceived(database, userId, now) {
  return database
    .prepare(
      `SELECT CASE WHEN l.anon_name IS NULL THEN l.sender_id END AS user_id,
              COUNT(*) AS count, MIN(l.deliver_at) AS first_at, MAX(l.deliver_at) AS last_at,
              SUM(CASE WHEN l.anon_name IS NOT NULL THEN 1 ELSE 0 END) AS anonymous_count
       ${LETTER_JOINS}
       WHERE ${RECIPIENT_VISIBLE}
       GROUP BY user_id`,
    )
    .all(userId, now);
}

function listUsersByIds(database, ids) {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(',');
  return database
    .prepare(
      `SELECT u.id, u.nickname, u.status,
              CASE WHEN json_valid(s.settings_json)
                   THEN json_extract(s.settings_json, '$.cityId') END AS city_id
       FROM users u LEFT JOIN post_user_settings s ON s.user_id = u.id
       WHERE u.id IN (${placeholders})`,
    )
    .all(...ids);
}

function listWall(database, options = {}) {
  const { now = Date.now(), limit = 12, cursor = null } = options;
  const conditions = [
    'l.pub_sender_ok = 1',
    'l.pub_recipient_ok = 1',
    DELIVERED,
    'l.deleted_at IS NULL',
  ];
  const parameters = [now];
  cursorClause('l.deliver_at', cursor, conditions, parameters);
  parameters.push(limit);
  return database
    .prepare(
      `SELECT ${LETTER_COLUMNS} ${LETTER_JOINS}
       WHERE ${conditions.join(' AND ')}
       ORDER BY l.deliver_at DESC, l.id DESC
       LIMIT ?`,
    )
    .all(...parameters);
}

function searchLetters(database, userId, options = {}) {
  const { now = Date.now(), limit = 20, cursor = null, pattern } = options;
  const conditions = [
    PARTICIPANT_VISIBLE,
    `(l.note LIKE ? ESCAPE '\\'
      OR COALESCE(l.track_title, '') LIKE ? ESCAPE '\\'
      OR COALESCE(l.track_artist, '') LIKE ? ESCAPE '\\')`,
  ];
  const parameters = [userId, userId, now, pattern, pattern, pattern];
  cursorClause('COALESCE(l.deliver_at, l.created_at)', cursor, conditions, parameters);
  parameters.push(limit);
  return database
    .prepare(
      `SELECT ${LETTER_COLUMNS} ${LETTER_JOINS}
       WHERE ${conditions.join(' AND ')}
       ORDER BY COALESCE(l.deliver_at, l.created_at) DESC, l.id DESC
       LIMIT ?`,
    )
    .all(...parameters);
}

function listTrash(database, userId, before) {
  return database
    .prepare(
      `SELECT ${LETTER_COLUMNS} ${LETTER_JOINS}
       WHERE l.recipient_id = ? AND l.deleted_at > ? AND l.purged_at IS NULL
         AND l.status <> 'hidden'
       ORDER BY l.deleted_at DESC, l.id DESC`,
    )
    .all(userId, before);
}

function purgeTrash(database, userId, letterId, before, now) {
  return (
    database
      .prepare(
        `UPDATE post_letters SET purged_at = ?
       WHERE id = ? AND recipient_id = ? AND deleted_at > ? AND purged_at IS NULL
         AND status <> 'hidden'`,
      )
      .run(now, letterId, userId, before).changes > 0
  );
}

function restoreTrash(database, userId, letterId, before, now) {
  return (
    database
      .prepare(
        `UPDATE post_letters SET deleted_at = NULL, updated_at = ?
       WHERE id = ? AND recipient_id = ? AND deleted_at > ? AND purged_at IS NULL
         AND status <> 'hidden'`,
      )
      .run(now, letterId, userId, before).changes > 0
  );
}

// ---- 限额统计 ----

function countSentSince(database, userId, since) {
  return database
    .prepare('SELECT COUNT(*) AS count FROM post_send_events WHERE sender_id = ? AND sent_at >= ?')
    .get(userId, since).count;
}

function countSentToRecipientSince(database, userId, recipientId, since) {
  return database
    .prepare(
      `SELECT COUNT(*) AS count FROM post_send_events
       WHERE sender_id = ? AND recipient_id = ? AND sent_at >= ?`,
    )
    .get(userId, recipientId, since).count;
}

function recordSend(database, senderId, recipientId, now, since) {
  database.prepare('DELETE FROM post_send_events WHERE sent_at < ?').run(since);
  database
    .prepare('INSERT INTO post_send_events (sender_id, recipient_id, sent_at) VALUES (?, ?, ?)')
    .run(senderId, recipientId, now);
}

function countInFlight(database, userId, now) {
  return database
    .prepare(
      `SELECT COUNT(*) AS count FROM post_letters
       WHERE sender_id = ? AND status = 'scheduled' AND deliver_at > ?`,
    )
    .get(userId, now).count;
}

// ---- 邮票 / 信纸 ----

function grantStamp(database, userId, stampId, letterId, now) {
  return (
    database
      .prepare(
        `INSERT OR IGNORE INTO post_user_stamps (user_id, stamp_id, letter_id, acquired_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(userId, stampId, letterId ?? null, now).changes > 0
  );
}

function listUserStamps(database, userId) {
  return database
    .prepare(
      `SELECT stamp_id, letter_id, acquired_at FROM post_user_stamps
       WHERE user_id = ? ORDER BY acquired_at ASC, stamp_id ASC`,
    )
    .all(userId);
}

function hasStamp(database, userId, stampId) {
  return Boolean(
    database
      .prepare('SELECT 1 FROM post_user_stamps WHERE user_id = ? AND stamp_id = ?')
      .get(userId, stampId),
  );
}

function grantStationery(database, userId, stationeryId, now) {
  return (
    database
      .prepare(
        `INSERT OR IGNORE INTO post_user_stationery (user_id, stationery_id, acquired_at)
         VALUES (?, ?, ?)`,
      )
      .run(userId, stationeryId, now).changes > 0
  );
}

function listUserStationery(database, userId) {
  return database
    .prepare(
      `SELECT stationery_id, acquired_at FROM post_user_stationery
       WHERE user_id = ? ORDER BY acquired_at ASC, stationery_id ASC`,
    )
    .all(userId);
}

function hasStationery(database, userId, stationeryId) {
  return Boolean(
    database
      .prepare('SELECT 1 FROM post_user_stationery WHERE user_id = ? AND stationery_id = ?')
      .get(userId, stationeryId),
  );
}

function collectionStats(database, userId, now, monthStart) {
  const sent = database
    .prepare(
      `SELECT COUNT(*) AS count, MAX(l.id) AS latest_id
       FROM post_letters l
       WHERE l.sender_id = ? AND ${DELIVERED}`,
    )
    .get(userId, now);
  const received = database
    .prepare(
      `SELECT COUNT(*) AS count, MAX(l.id) AS latest_id
       FROM post_letters l
       WHERE l.recipient_id = ? AND ${DELIVERED} AND l.deleted_at IS NULL`,
    )
    .get(userId, now);
  const replies = database
    .prepare(
      `SELECT COUNT(*) AS count, MAX(l.id) AS latest_id
       FROM post_letters l
       WHERE l.sender_id = ? AND l.parent_id IS NOT NULL AND ${DELIVERED}`,
    )
    .get(userId, now);
  const selfLetter = database
    .prepare(
      `SELECT 1 AS found FROM post_letters l
       WHERE l.sender_id = ? AND l.recipient_id = ? AND ${DELIVERED} LIMIT 1`,
    )
    .get(userId, userId, now);
  const night = database
    .prepare(
      `SELECT 1 AS found FROM post_letters l
       WHERE l.sender_id = ? AND ${DELIVERED}
         AND CAST(strftime('%H', l.deliver_at / 1000, 'unixepoch', 'localtime') AS INTEGER) BETWEEN 0 AND 5
       LIMIT 1`,
    )
    .get(userId, now);
  const month = database
    .prepare(
      `SELECT 1 AS found FROM post_letters l
       WHERE l.sender_id = ? AND ${DELIVERED} AND l.deliver_at >= ?
       LIMIT 1`,
    )
    .get(userId, now, monthStart);
  const thread = database
    .prepare(
      `SELECT COALESCE(MAX(length), 0) AS value FROM (
         SELECT COUNT(*) AS length FROM post_letters l
         WHERE ${DELIVERED} AND (l.sender_id = ? OR (l.recipient_id = ? AND l.deleted_at IS NULL))
         GROUP BY COALESCE(l.root_id, l.id)
       )`,
    )
    .get(now, userId, userId);
  const peers = database
    .prepare(
      `SELECT COUNT(*) AS count FROM (
         SELECT l.recipient_id AS peer FROM post_letters l
         WHERE l.sender_id = ? AND ${DELIVERED}
         UNION
         SELECT l.sender_id AS peer FROM post_letters l
         WHERE l.recipient_id = ? AND ${DELIVERED} AND l.deleted_at IS NULL
       )`,
    )
    .get(userId, now, userId, now);
  return {
    sent: sent.count,
    latestSentId: sent.latest_id,
    received: received.count,
    latestReceivedId: received.latest_id,
    replies: replies.count,
    latestReplyId: replies.latest_id,
    distinctPenPals: peers.count,
    selfLetter: Boolean(selfLetter),
    nightDelivery: Boolean(night),
    monthLetter: Boolean(month),
    maxThreadLength: thread.value,
  };
}

// ---- 拒收名单 ----

function isBlocked(database, blockerId, blockedId) {
  return Boolean(
    database
      .prepare('SELECT 1 FROM post_blocks WHERE blocker_id = ? AND blocked_id = ?')
      .get(blockerId, blockedId),
  );
}

function listBlocks(database, userId) {
  return database
    .prepare(
      `SELECT b.blocked_id AS user_id, u.nickname, b.created_at
       FROM post_blocks b JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = ?
       ORDER BY b.created_at DESC`,
    )
    .all(userId);
}

function addBlock(database, blockerId, blockedId, now) {
  return (
    database
      .prepare(
        `INSERT OR IGNORE INTO post_blocks (blocker_id, blocked_id, created_at)
         VALUES (?, ?, ?)`,
      )
      .run(blockerId, blockedId, now).changes > 0
  );
}

function removeBlock(database, blockerId, blockedId) {
  return (
    database
      .prepare('DELETE FROM post_blocks WHERE blocker_id = ? AND blocked_id = ?')
      .run(blockerId, blockedId).changes > 0
  );
}

// ---- 个人设置 ----

function readSettings(database, userId) {
  return database
    .prepare('SELECT settings_json FROM post_user_settings WHERE user_id = ?')
    .get(userId);
}

function writeSettings(database, userId, settings, now) {
  database
    .prepare(
      `INSERT INTO post_user_settings (user_id, settings_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         settings_json = excluded.settings_json,
         updated_at = excluded.updated_at`,
    )
    .run(userId, JSON.stringify(settings), now);
}

// ---- 管理员参数 ----

function readConfig(database) {
  const rows = database.prepare('SELECT key, value FROM post_config').all();
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

function writeConfig(database, limits) {
  const write = database.transaction(() => {
    const statement = database.prepare(
      `INSERT INTO post_config (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );
    for (const [name, value] of Object.entries(limits)) {
      const key = CONFIG_KEYS[name];
      if (!key) continue;
      statement.run(key, String(value));
    }
  });
  write();
}

// 批量读取本地曲目快照，列表不会逐封信查询数据库（避免 N+1）。
function localTrackSnapshots(database, ids) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const placeholders = unique.map(() => '?').join(',');
  const rows = database
    .prepare(
      `SELECT id, title, artist, cover_path, mime_type
       FROM uploaded_music WHERE id IN (${placeholders})`,
    )
    .all(...unique);
  return new Map(rows.map((row) => [String(row.id), row]));
}

// —— 明信片附件 ——
function insertAttachment(database, attachment) {
  const result = database
    .prepare(
      `INSERT INTO post_attachments
         (letter_id, uploader_id, kind, original_name, stored_name, mime_type, file_size, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      attachment.letterId ?? null,
      attachment.uploaderId,
      attachment.kind,
      attachment.originalName,
      attachment.storedName,
      attachment.mimeType,
      attachment.fileSize,
      attachment.createdAt,
    );
  return Number(result.lastInsertRowid);
}

function findAttachment(database, attachmentId) {
  return database.prepare('SELECT * FROM post_attachments WHERE id = ?').get(attachmentId);
}

function listAttachmentsForLetters(database, letterIds) {
  if (!letterIds.length) return [];
  const placeholders = letterIds.map(() => '?').join(', ');
  return database
    .prepare(`SELECT * FROM post_attachments WHERE letter_id IN (${placeholders}) ORDER BY id`)
    .all(...letterIds);
}

function listAttachmentsOfLetter(database, letterId) {
  return database
    .prepare('SELECT * FROM post_attachments WHERE letter_id = ? ORDER BY id')
    .all(letterId);
}

function listPendingAttachments(database, uploaderId, ids) {
  if (!ids.length) return [];
  const placeholders = ids.map(() => '?').join(', ');
  return database
    .prepare(
      `SELECT * FROM post_attachments
       WHERE id IN (${placeholders}) AND uploader_id = ? AND letter_id IS NULL`,
    )
    .all(...ids, uploaderId);
}

function linkAttachments(database, ids, letterId) {
  if (!ids.length) return;
  const placeholders = ids.map(() => '?').join(', ');
  database
    .prepare(
      `UPDATE post_attachments SET letter_id = ?
       WHERE id IN (${placeholders}) AND letter_id IS NULL`,
    )
    .run(letterId, ...ids);
}

function countAttachments(database, letterId) {
  return database
    .prepare('SELECT COUNT(*) AS count FROM post_attachments WHERE letter_id = ?')
    .get(letterId).count;
}

// 删除一封信里不在 keepIds 中的附件，返回被删除的行（调用方负责删文件）。
function detachAttachments(database, letterId, keepIds = []) {
  const rows = listAttachmentsOfLetter(database, letterId);
  const keep = new Set(keepIds);
  const removed = rows.filter((row) => !keep.has(row.id));
  if (!removed.length) return [];
  const placeholders = removed.map(() => '?').join(', ');
  database
    .prepare(`DELETE FROM post_attachments WHERE id IN (${placeholders})`)
    .run(...removed.map((row) => row.id));
  return removed;
}

function deleteAttachment(database, attachmentId) {
  database.prepare('DELETE FROM post_attachments WHERE id = ?').run(attachmentId);
}

function listStalePendingAttachments(database, before) {
  return database
    .prepare('SELECT * FROM post_attachments WHERE letter_id IS NULL AND created_at < ?')
    .all(before);
}

function listAttachmentsOfLetters(database, letterIds) {
  return listAttachmentsForLetters(database, letterIds);
}

module.exports = {
  addBlock,
  collectionStats,
  countInFlight,
  countInboxUnread,
  countOutboxByStatus,
  countSentSince,
  countSentToRecipientSince,
  createLetter,
  countAttachments,
  deleteAttachment,
  detachAttachments,
  deleteLetter,
  findAttachment,
  findLetter,
  firstDeliveries,
  grantStamp,
  grantStationery,
  hasStamp,
  hasStationery,
  insertAttachment,
  isBlocked,
  isVisibleToRecipient,
  listBlocks,
  listAttachmentsForLetters,
  listAttachmentsOfLetter,
  listAttachmentsOfLetters,
  listInbox,
  listLettersBetween,
  listOutbox,
  listPenPalsReceived,
  listPenPalsSent,
  listPendingAttachments,
  listStalePendingAttachments,
  listThread,
  listTrash,
  listUserStationery,
  listUserStamps,
  listUsersByIds,
  listWall,
  linkAttachments,
  localTrackSnapshots,
  purgeTrash,
  recordSend,
  readConfig,
  readSettings,
  removeBlock,
  restoreTrash,
  searchLetters,
  threadLengths,
  updateLetter,
  writeConfig,
  writeSettings,
};
