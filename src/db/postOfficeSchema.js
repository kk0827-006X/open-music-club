// 乐笺邮局的信件、收件偏好、寄送额度和附件结构。
const { DEFAULT_LIMITS } = require('../config/postOffice');

function initializePostOfficeSchema(database) {
  database.exec(`
-- 乐笺邮局：信件本体。时间统一使用 epoch 毫秒，便于前后端直接比较。
-- 预约信在到达 deliver_at 时才对收件人可见，草稿不会投递。
CREATE TABLE IF NOT EXISTS post_letters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES post_letters(id) ON DELETE SET NULL,
  root_id INTEGER,
  track_key TEXT,
  track_title TEXT,
  track_artist TEXT,
  note TEXT NOT NULL DEFAULT '',
  stationery_id TEXT,
  stamp_id TEXT,
  anon_name TEXT,
  recipient_alias TEXT,
  deliver_at INTEGER,
  read_at INTEGER,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'scheduled', 'delivered', 'read', 'hidden')),
  pub_sender_ok INTEGER NOT NULL DEFAULT 0 CHECK (pub_sender_ok IN (0, 1)),
  pub_recipient_ok INTEGER NOT NULL DEFAULT 0 CHECK (pub_recipient_ok IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  purged_at INTEGER
);

CREATE INDEX IF NOT EXISTS index_post_letters_inbox
  ON post_letters(recipient_id, deliver_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS index_post_letters_outbox
  ON post_letters(sender_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS index_post_letters_root
  ON post_letters(COALESCE(root_id, id), created_at, id);
CREATE INDEX IF NOT EXISTS index_post_letters_wall
  ON post_letters(pub_sender_ok, pub_recipient_ok, deliver_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS index_post_letters_status
  ON post_letters(status, created_at DESC);

-- 邮票与信纸：主键即幂等，重复结算不会重复发放。
CREATE TABLE IF NOT EXISTS post_user_stamps (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stamp_id TEXT NOT NULL,
  letter_id INTEGER,
  acquired_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, stamp_id)
);

CREATE TABLE IF NOT EXISTS post_user_stationery (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stationery_id TEXT NOT NULL,
  acquired_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, stationery_id)
);

-- 拒收名单：投递时拦截，阻断的是“新的投递”，不删除历史信件。
CREATE TABLE IF NOT EXISTS post_blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

-- 个人偏好用小 JSON 保存；规模小，不为此拆宽表。
CREATE TABLE IF NOT EXISTS post_user_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  settings_json TEXT NOT NULL
    CHECK (json_valid(settings_json) AND length(settings_json) <= 2000),
  updated_at INTEGER NOT NULL
);

-- 管理员可调的限额参数（每日 20 / 单人 5 / 在途 50 的初始值）。
CREATE TABLE IF NOT EXISTS post_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 已提交的寄送单独计数。撤回草稿或清空回收站都不会退还当天的已用额度。
CREATE TABLE IF NOT EXISTS post_send_events (
  id INTEGER PRIMARY KEY,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  sent_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS index_post_send_events_sender
  ON post_send_events(sender_id, sent_at, recipient_id);
CREATE INDEX IF NOT EXISTS index_post_send_events_expiry ON post_send_events(sent_at);

-- 明信片附件：图片或文件先上传为“未绑定”（letter_id 为空），保存信件时再绑定。
-- 文件本体在 storage/post-attachments 下，数据库只存元数据，下载必须走登录校验接口。
CREATE TABLE IF NOT EXISTS post_attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  letter_id INTEGER REFERENCES post_letters(id) ON DELETE CASCADE,
  uploader_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'file')),
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS index_post_attachments_letter
  ON post_attachments(letter_id, id);
CREATE INDEX IF NOT EXISTS index_post_attachments_pending
  ON post_attachments(uploader_id, created_at DESC) WHERE letter_id IS NULL;

-- SQLite 删除行时先在同一事务登记待清理文件，包括删除账号引发的级联。
CREATE TABLE IF NOT EXISTS post_attachment_file_cleanup (
  stored_name TEXT PRIMARY KEY NOT NULL
);

CREATE TRIGGER IF NOT EXISTS queue_post_attachment_file_cleanup
AFTER DELETE ON post_attachments
BEGIN
  INSERT OR IGNORE INTO post_attachment_file_cleanup (stored_name) VALUES (OLD.stored_name);
END;

INSERT OR IGNORE INTO post_config (key, value) VALUES
  ('daily_send_limit', '${DEFAULT_LIMITS.dailySendLimit}'),
  ('daily_recipient_limit', '${DEFAULT_LIMITS.dailyRecipientLimit}'),
  ('in_flight_limit', '${DEFAULT_LIMITS.inFlightLimit}');
  `);
}

module.exports = {
  initializePostOfficeSchema,
};
