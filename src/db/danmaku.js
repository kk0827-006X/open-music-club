function initializeDanmakuSchema(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS danmaku_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL CHECK (source IN ('local', 'netease')),
      source_id TEXT NOT NULL,
      position_ms INTEGER NOT NULL CHECK (position_ms >= 0),
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('text', 'image', 'voice')),
      content TEXT NOT NULL CHECK (length(content) <= 60),
      media_name TEXT UNIQUE,
      media_mime TEXT,
      media_duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (media_duration_ms BETWEEN 0 AND 60000),
      CHECK (
        (kind = 'text' AND media_name IS NULL AND media_mime IS NULL AND length(content) > 0
         AND media_duration_ms = 0) OR
        (kind = 'image' AND media_name IS NOT NULL AND media_mime IS NOT NULL
         AND media_mime IN ('image/jpeg', 'image/png', 'image/webp') AND media_duration_ms = 0) OR
        (kind = 'voice' AND media_name IS NOT NULL AND media_mime IS NOT NULL
         AND media_mime = 'audio/wav' AND media_duration_ms > 0)
      )
    );
    CREATE INDEX IF NOT EXISTS index_danmaku_track_position
      ON danmaku_messages(source, source_id, position_ms, id);
    CREATE INDEX IF NOT EXISTS index_danmaku_user
      ON danmaku_messages(user_id);

    CREATE TABLE IF NOT EXISTS danmaku_send_state (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      last_sent_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS danmaku_media_cleanup (
      media_name TEXT PRIMARY KEY,
      due_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS index_danmaku_media_cleanup_due
      ON danmaku_media_cleanup(due_ms, media_name);

    -- 撤回、注销级联和本地歌曲删除都在同一数据库事务内记录待回收文件。
    CREATE TRIGGER IF NOT EXISTS collect_deleted_danmaku_media
      AFTER DELETE ON danmaku_messages FOR EACH ROW
      WHEN OLD.media_name IS NOT NULL
      BEGIN
        INSERT INTO danmaku_media_cleanup (media_name, due_ms) VALUES (OLD.media_name, 0)
        ON CONFLICT(media_name) DO UPDATE SET due_ms = 0;
      END;

    CREATE TRIGGER IF NOT EXISTS delete_local_track_danmaku
      AFTER DELETE ON uploaded_music FOR EACH ROW
      BEGIN
        DELETE FROM danmaku_messages WHERE source = 'local' AND source_id = CAST(OLD.id AS TEXT);
      END;
  `);
}

const WINDOW_LIMIT = 80;

function createDanmakuRepository(database) {
  const selectWindow = database.prepare(`
    SELECT message.*, users.nickname
      FROM (
        SELECT id, position_ms, user_id, kind, content, media_name, media_duration_ms
          FROM danmaku_messages
         WHERE source = ? AND source_id = ? AND position_ms BETWEEN ? AND ?
         ORDER BY id DESC LIMIT ?
      ) AS message
      JOIN users ON users.id = message.user_id
     ORDER BY message.position_ms, message.id
  `);
  const insertMessage = database.prepare(`
    INSERT INTO danmaku_messages (
      source, source_id, position_ms, user_id, kind, content, media_name, media_mime, media_duration_ms
    ) VALUES (
      @source, @sourceId, @positionMs, @userId, @kind, @content, @mediaName, @mediaMime, @mediaDurationMs
    )
    RETURNING id, position_ms, user_id, kind, content, media_name, media_duration_ms
  `);
  const updateSendState = database.prepare(`
    INSERT INTO danmaku_send_state (user_id, last_sent_ms) VALUES (@userId, @now)
    ON CONFLICT(user_id) DO UPDATE SET last_sent_ms = excluded.last_sent_ms
    WHERE excluded.last_sent_ms - danmaku_send_state.last_sent_ms >= @cooldown
  `);
  const selectMedia = database.prepare(
    'SELECT media_name, media_mime FROM danmaku_messages WHERE id = ? AND media_name IS NOT NULL',
  );
  const removeOwned = database.prepare('DELETE FROM danmaku_messages WHERE id = ? AND user_id = ?');
  const selectDue = database.prepare(`
    SELECT media_name FROM danmaku_media_cleanup AS pending
     WHERE due_ms <= ? AND NOT EXISTS (
       SELECT 1 FROM danmaku_messages WHERE media_name = pending.media_name
     )
     ORDER BY due_ms, media_name LIMIT ?
  `);
  const insertReservation = database.prepare(
    'INSERT INTO danmaku_media_cleanup (media_name, due_ms) VALUES (?, ?)',
  );
  const updateDue = database.prepare(
    'UPDATE danmaku_media_cleanup SET due_ms = ? WHERE media_name = ?',
  );
  const deleteReservation = database.prepare(
    'DELETE FROM danmaku_media_cleanup WHERE media_name = ?',
  );

  return {
    list({ source, sourceId, start, end }) {
      return selectWindow.all(source, sourceId, start, end, WINDOW_LIMIT);
    },
    insert: (fields) => insertMessage.get(fields),
    advanceSendState: (fields) => updateSendState.run(fields).changes > 0,
    findMedia: (id) => selectMedia.get(id),
    remove: (id, userId) => removeOwned.run(id, userId).changes > 0,
    dueMedia: (now, limit) => selectDue.all(now, limit),
    reserveMedia: (name, due) => insertReservation.run(name, due),
    deferMedia: (name, due) => updateDue.run(due, name),
    releaseMedia: (name) => deleteReservation.run(name).changes > 0,
  };
}

module.exports = { initializeDanmakuSchema, createDanmakuRepository };
