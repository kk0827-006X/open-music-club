const fs = require('node:fs');
const path = require('node:path');

const SEED_FILE = path.join(__dirname, 'seeds', 'fingerprint-seed.json');

function initializeFingerprintSchema(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS fingerprint_chroma (
      song_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      frames INTEGER NOT NULL,
      fps REAL NOT NULL,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fingerprint_songs (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      duration_sec REAL NOT NULL,
      hash_count INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fingerprint_hashes (
      song_id TEXT NOT NULL,
      h INTEGER NOT NULL,
      t INTEGER NOT NULL,
      PRIMARY KEY (song_id, h, t)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_fingerprint_hash ON fingerprint_hashes (h);
  `);
}

/** 首次访问识曲库时把预生成的指纹导入库；已有数据则跳过。 */
function seedFingerprints(database) {
  const insertSong = database.prepare(
    'INSERT INTO fingerprint_songs (id, title, duration_sec, hash_count, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  const insertHash = database.prepare(
    'INSERT OR IGNORE INTO fingerprint_hashes (song_id, h, t) VALUES (?, ?, ?)',
  );
  const insertChroma = database.prepare(
    'INSERT OR REPLACE INTO fingerprint_chroma (song_id, title, frames, fps, data) VALUES (?, ?, ?, ?, ?)',
  );

  const run = database.transaction(() => {
    if (database.prepare('SELECT 1 FROM fingerprint_songs LIMIT 1').get()) return;
    const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
    const updateCount = database.prepare(
      'UPDATE fingerprint_songs SET hash_count = ? WHERE id = ?',
    );
    for (const song of seed) {
      insertSong.run(
        song.id,
        song.title,
        song.durationSec,
        song.hashCount,
        song.createdAt || Date.now(),
      );
      const flat = song.hashes || [];
      let count = 0;
      for (let i = 0; i + 1 < flat.length; i += 2)
        count += insertHash.run(song.id, flat[i], flat[i + 1]).changes;
      updateCount.run(count, song.id);
      if (song.chroma && Array.isArray(song.chroma.data)) {
        insertChroma.run(
          song.id,
          song.title,
          Math.floor(song.chroma.data.length / 12),
          song.chroma.fps || 5.38,
          JSON.stringify(song.chroma.data),
        );
      }
    }
  });
  run.immediate();
}

function listSongs(database) {
  return database
    .prepare(
      'SELECT id, title, duration_sec AS durationSec, hash_count AS hashCount, created_at AS createdAt FROM fingerprint_songs ORDER BY created_at',
    )
    .all();
}

function loadHashes(database) {
  return database.prepare('SELECT song_id AS songId, h, t FROM fingerprint_hashes').all();
}

module.exports = { initializeFingerprintSchema, seedFingerprints, listSongs, loadHashes };
