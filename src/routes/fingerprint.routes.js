const express = require('express');
const { seedFingerprints, listSongs } = require('../db/fingerprint');
const { createFingerprintService } = require('../services/fingerprint.service');
const { createMelodyService } = require('../services/melody.service');

// 最多 20 秒，每秒至多 30 个峰、每峰至多 5 对。旋律每帧为 12 个音级。
function validQuery({ hashes, chroma }) {
  if (!Array.isArray(hashes) || hashes.length > 6000 || hashes.length % 2) return false;
  if (!hashes.every((v, i) => Number.isSafeInteger(v) && v >= 0 && v <= (i % 2 ? 862 : 0x0fffffff)))
    return false;
  if (chroma === undefined) return hashes.length > 0;
  const data = chroma?.data;
  return (
    Array.isArray(data) &&
    data.length >= 120 &&
    data.length <= 108 * 12 &&
    data.length % 12 === 0 &&
    data.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
  );
}

function createFingerprintRouter({ database }) {
  const router = express.Router();
  const fingerprint = createFingerprintService({ database });
  const melody = createMelodyService({ database });
  let library;
  function loadLibrary() {
    if (!library) {
      seedFingerprints(database);
      const list = listSongs(database);
      library = { songs: list.length, hashes: list.reduce((n, s) => n + s.hashCount, 0), list };
    }
    return library;
  }
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/library', (req, res) => res.json({ success: true, ...loadLibrary() }));
  router.post('/match', (req, res) => {
    if (!validQuery(req.body ?? {}))
      return res.status(400).json({ success: false, message: '音频特征无效' });
    loadLibrary();
    const { hashes, chroma } = req.body;
    const result = fingerprint.match(hashes);
    if (result.accepted) return res.json({ success: true, channel: 'fingerprint', ...result });
    if (chroma) {
      const frames = [];
      for (let i = 0; i < chroma.data.length; i += 12) frames.push(chroma.data.slice(i, i + 12));
      const match = melody.match(frames);
      if (match.accepted)
        return res.json({ success: true, accepted: true, channel: 'melody', best: match.best });
    }
    return res.json({ success: true, accepted: false, channel: null, best: null });
  });
  return router;
}
module.exports = { createFingerprintRouter };
