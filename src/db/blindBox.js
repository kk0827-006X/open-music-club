function initializeBlindBoxSchema(database) {
  database.transaction(() =>
    database.exec(`
    CREATE TABLE IF NOT EXISTS blind_box_tracks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL CHECK (source IN ('local', 'netease')),
      source_id TEXT NOT NULL,
      style TEXT NOT NULL,
      tag_source TEXT NOT NULL DEFAULT 'genre' CHECK (tag_source IN ('genre', 'keyword')),
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT,
      cover_url TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (source, source_id, style)
    );

    CREATE INDEX IF NOT EXISTS index_blind_box_tracks_freshness
      ON blind_box_tracks(source, created_at DESC, id DESC);

    CREATE INDEX IF NOT EXISTS index_blind_box_tracks_style_freshness
      ON blind_box_tracks(source, style, created_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS blind_box_draws (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      style TEXT NOT NULL,
      track_count INTEGER NOT NULL CHECK (track_count BETWEEN 1 AND 5),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS index_blind_box_draws_user
      ON blind_box_draws(user_id, created_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS blind_box_draw_items (
      draw_id INTEGER NOT NULL,
      position INTEGER NOT NULL CHECK (position >= 0),
      source TEXT NOT NULL CHECK (source IN ('local', 'netease')),
      source_id TEXT NOT NULL,
      style TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT,
      cover_url TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
      PRIMARY KEY (draw_id, position),
      FOREIGN KEY (draw_id) REFERENCES blind_box_draws(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS index_blind_box_draw_items_track
      ON blind_box_draw_items(source, source_id);

    CREATE TABLE IF NOT EXISTS blind_box_favorites (
      user_id INTEGER NOT NULL,
      draw_id INTEGER NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, draw_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (draw_id) REFERENCES blind_box_draws(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS index_blind_box_favorites_user
      ON blind_box_favorites(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS blind_box_track_stats (
      source TEXT NOT NULL CHECK (source IN ('local', 'netease')),
      source_id TEXT NOT NULL,
      style TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT,
      cover_url TEXT,
      draw_count INTEGER NOT NULL DEFAULT 0 CHECK (draw_count >= 0),
      last_drawn_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (source, source_id, style)
    );

    CREATE INDEX IF NOT EXISTS index_blind_box_track_stats_style
      ON blind_box_track_stats(style, draw_count DESC);

    -- 删除本站歌曲时保留抽取快照，并在同一事务内移出盲盒榜单。
    CREATE TRIGGER IF NOT EXISTS remove_deleted_local_music_from_blind_box
      AFTER DELETE ON uploaded_music
      FOR EACH ROW
      BEGIN
        DELETE FROM blind_box_track_stats WHERE source = 'local' AND source_id = CAST(OLD.id AS TEXT);
        DELETE FROM blind_box_tracks WHERE source = 'local' AND source_id = CAST(OLD.id AS TEXT);
      END;
  `),
  )();
}

// 音乐盲盒的数据访问层：建表、查询与写入，抽样、风格映射等规则在 service 中。
const POOL_LIMIT = 2000;
const HISTORY_LIMIT = 100;

function listLocalTracks(database) {
  return database
    .prepare(
      `SELECT id, title, artist, album, genre, cover_path, duration_ms
       FROM uploaded_music
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(POOL_LIMIT);
}

function listCachedTracks(database, style) {
  if (style === 'all') {
    return database
      .prepare(
        `SELECT source, source_id, style, title, artist, album, cover_url, duration_ms
         FROM blind_box_tracks
         WHERE source = 'netease'
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
      .all(POOL_LIMIT);
  }
  return database
    .prepare(
      `SELECT source, source_id, style, title, artist, album, cover_url, duration_ms
       FROM blind_box_tracks
       WHERE source = 'netease' AND style = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
    )
    .all(style, POOL_LIMIT);
}

function latestCachedAt(database, style) {
  const row = database
    .prepare(
      "SELECT MAX(created_at) AS latest FROM blind_box_tracks WHERE source = 'netease' AND style = ?",
    )
    .get(style);
  return row?.latest ? Date.parse(`${String(row.latest).replace(' ', 'T')}Z`) : 0;
}

function saveCachedTracks(database, tracks, refreshedAt = Date.now()) {
  const timestamp = new Date(refreshedAt).toISOString().slice(0, 19).replace('T', ' ');
  const insert = database.prepare(
    `INSERT INTO blind_box_tracks
      (source, source_id, style, tag_source, title, artist, album, cover_url, duration_ms, created_at)
     VALUES ('netease', ?, ?, 'keyword', ?, ?, ?, ?, ?, ?)
     ON CONFLICT(source, source_id, style) DO UPDATE SET
       title = excluded.title,
       artist = excluded.artist,
       album = excluded.album,
       cover_url = COALESCE(excluded.cover_url, blind_box_tracks.cover_url),
       duration_ms = excluded.duration_ms,
       created_at = excluded.created_at`,
  );
  return database.transaction((rows) => {
    let saved = 0;
    for (const track of rows) {
      saved += insert.run(
        track.sourceId,
        track.style,
        track.title,
        track.artist,
        track.album ?? null,
        track.coverUrl ?? null,
        track.durationMs ?? 0,
        timestamp,
      ).changes;
    }
    return saved;
  })(tracks);
}

function recordDraw(database, { userId, style, tracks }) {
  const insertDraw = database.prepare(
    'INSERT INTO blind_box_draws (user_id, style, track_count) VALUES (?, ?, ?)',
  );
  const insertItem = database.prepare(
    `INSERT INTO blind_box_draw_items
      (draw_id, position, source, source_id, style, title, artist, album, cover_url, duration_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const bumpStats = database.prepare(
    `INSERT INTO blind_box_track_stats
      (source, source_id, style, title, artist, album, cover_url, draw_count, last_drawn_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
     ON CONFLICT(source, source_id, style) DO UPDATE SET
       draw_count = draw_count + 1,
       last_drawn_at = CURRENT_TIMESTAMP,
       title = excluded.title,
       artist = excluded.artist,
       album = excluded.album,
       cover_url = COALESCE(excluded.cover_url, blind_box_track_stats.cover_url)`,
  );
  return database.transaction(() => {
    const drawId = Number(insertDraw.run(userId, style, tracks.length).lastInsertRowid);
    tracks.forEach((track, position) => {
      insertItem.run(
        drawId,
        position,
        track.source,
        track.sourceId,
        track.style,
        track.title,
        track.artist,
        track.album ?? null,
        track.coverUrl ?? null,
        track.durationMs ?? 0,
      );
      bumpStats.run(
        track.source,
        track.sourceId,
        track.style,
        track.title,
        track.artist,
        track.album ?? null,
        track.coverUrl ?? null,
      );
    });
    pruneDraws(database, userId);
    return drawId;
  })();
}

// 未收藏的历史只保留最近若干箱，避免抽取记录无限增长；收藏箱永久保留。
function pruneDraws(database, userId) {
  database
    .prepare(
      `DELETE FROM blind_box_draws
       WHERE user_id = ?
         AND id NOT IN (SELECT draw_id FROM blind_box_favorites WHERE user_id = ?)
         AND id NOT IN (
           SELECT id FROM blind_box_draws WHERE user_id = ? ORDER BY id DESC LIMIT ?
         )`,
    )
    .run(userId, userId, userId, HISTORY_LIMIT);
}

function findDraw(database, userId, drawId) {
  return database
    .prepare(
      `SELECT id, user_id, style, track_count, created_at
       FROM blind_box_draws WHERE id = ? AND user_id = ?`,
    )
    .get(drawId, userId);
}

function listDrawItems(database, drawId) {
  return database
    .prepare(
      `SELECT item.source, item.source_id, item.style, item.title, item.artist, item.album,
         CASE WHEN item.source = 'local' AND music.id IS NULL THEN NULL
              ELSE COALESCE(NULLIF(item.cover_url, ''), cached.cover_url) END AS cover_url,
         item.duration_ms,
         (item.source = 'netease' OR music.id IS NOT NULL) AS available
       FROM blind_box_draw_items item
       LEFT JOIN uploaded_music music
         ON item.source = 'local' AND music.id = item.source_id
       LEFT JOIN blind_box_tracks cached
         ON item.source = 'netease' AND cached.source = item.source
         AND cached.source_id = item.source_id AND cached.style = item.style
       WHERE item.draw_id = ? ORDER BY item.position`,
    )
    .all(drawId);
}

function lastDrawKeys(database, userId) {
  const rows = database
    .prepare(
      `SELECT source, source_id FROM blind_box_draw_items
       WHERE draw_id = (SELECT id FROM blind_box_draws WHERE user_id = ? ORDER BY id DESC LIMIT 1)`,
    )
    .all(userId);
  return rows.map((item) => `${item.source}:${item.source_id}`);
}

function isFavorited(database, userId, drawId) {
  return Boolean(
    database
      .prepare('SELECT 1 FROM blind_box_favorites WHERE user_id = ? AND draw_id = ?')
      .get(userId, drawId),
  );
}

function addFavorite(database, userId, drawId) {
  database
    .prepare(
      `INSERT OR IGNORE INTO blind_box_favorites (user_id, draw_id)
     SELECT user_id, id FROM blind_box_draws WHERE user_id = ? AND id = ?`,
    )
    .run(userId, drawId);
}

function removeFavorite(database, userId, drawId) {
  database
    .prepare('DELETE FROM blind_box_favorites WHERE user_id = ? AND draw_id = ?')
    .run(userId, drawId);
}

function listFavoriteBoxes(database, userId, limit, offset) {
  return database
    .prepare(
      `SELECT d.id, d.style, d.track_count, d.created_at, f.created_at AS favorited_at
       FROM blind_box_favorites f
       JOIN blind_box_draws d ON d.id = f.draw_id
       WHERE f.user_id = ?
       ORDER BY f.created_at DESC, d.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(userId, limit, offset);
}

function countFavorites(database, userId) {
  return database
    .prepare('SELECT COUNT(*) AS count FROM blind_box_favorites WHERE user_id = ?')
    .get(userId).count;
}

function listRanking(database, { style, metric, limit }) {
  const order =
    metric === 'draw'
      ? 'draw_count DESC, favorite_count DESC'
      : 'favorite_count DESC, draw_count DESC';
  const allStyles = style === 'all';
  const parameters = allStyles ? [limit] : [style, style, limit];
  // 直接统计有效收藏，账号注销级联删除后榜单会同步回落。
  return database
    .prepare(
      `WITH favorite_totals AS (
         SELECT item.source, item.source_id, COUNT(DISTINCT item.draw_id) AS total
         FROM blind_box_favorites favorite
         JOIN blind_box_draw_items item ON item.draw_id = favorite.draw_id
         ${allStyles ? '' : 'WHERE item.style = ?'}
         GROUP BY item.source, item.source_id
       )
       SELECT stats.source, stats.source_id,
         MAX(stats.title) AS title, MAX(stats.artist) AS artist, MAX(stats.cover_url) AS cover_url,
         MAX(stats.style) AS style,
         SUM(stats.draw_count) AS draw_count, MAX(COALESCE(favorite_totals.total, 0)) AS favorite_count
       FROM blind_box_track_stats stats
       LEFT JOIN favorite_totals ON favorite_totals.source = stats.source
         AND favorite_totals.source_id = stats.source_id
       ${allStyles ? '' : 'WHERE stats.style = ?'}
       GROUP BY stats.source, stats.source_id
       ORDER BY ${order}, title, stats.source, stats.source_id
       LIMIT ?`,
    )
    .all(...parameters);
}

module.exports = {
  addFavorite,
  initializeBlindBoxSchema,
  countFavorites,
  findDraw,
  isFavorited,
  lastDrawKeys,
  latestCachedAt,
  listCachedTracks,
  listDrawItems,
  listFavoriteBoxes,
  listLocalTracks,
  listRanking,
  recordDraw,
  removeFavorite,
  saveCachedTracks,
};
