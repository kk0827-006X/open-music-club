const { listSongs, loadHashes } = require('../db/fingerprint');

const SAMPLE_RATE = 11025;
const HOP = 256;
const MIN_VOTES = 20;
// 命中率下限：整首歌查询会生成大量哈希，绝对票数不足以区分真假
const MIN_VOTE_RATE = 0.015;

/**
 * 指纹匹配服务：索引常驻内存，查询时按 (歌曲, 时间偏移) 投票。
 * 前端只负责解码音频并算出查询哈希，匹配与判定全部在后端完成。
 */
function createFingerprintService({ database }) {
  let index = null;
  let songs = [];

  function ensureIndex() {
    if (index) return;
    index = new Map();
    for (const row of loadHashes(database)) {
      let list = index.get(row.h);
      if (!list) {
        list = [];
        index.set(row.h, list);
      }
      list.push({ songId: row.songId, t: row.t });
    }
    songs = listSongs(database);
  }

  /**
   * @param {number[]} queryHashes 扁平数组 [h, t, h, t, ...]
   */
  function match(queryHashes) {
    ensureIndex();
    if (!Array.isArray(queryHashes) || queryHashes.length < 2) {
      return { accepted: false, best: null, queryHashes: 0, queryHits: 0 };
    }
    const total = Math.floor(queryHashes.length / 2);
    const votes = new Map();
    let queryHits = 0;
    const seen = new Set();

    for (let i = 0; i + 1 < queryHashes.length; i += 2) {
      const h = queryHashes[i];
      const t = queryHashes[i + 1];
      // 同一帧的同一特征只能投一次票。
      const pair = h * 1024 + t;
      if (seen.has(pair)) continue;
      seen.add(pair);
      const hits = index.get(h);
      if (!hits || !hits.length) continue;
      queryHits += 1;
      for (const hit of hits) {
        const key = `${hit.songId}|${hit.t - t}`;
        votes.set(key, (votes.get(key) || 0) + 1);
      }
    }

    let best = null;
    for (const [key, count] of votes) {
      if (best && best.votes >= count) continue;
      const [songId, offset] = key.split('|');
      const song = songs.find((item) => item.id === songId);
      best = {
        songId,
        title: song.title,
        votes: count,
        offsetSec: Number(((Number(offset) * HOP) / SAMPLE_RATE).toFixed(1)),
      };
    }
    const voteRate = best ? best.votes / total : 0;
    const accepted = Boolean(best && best.votes >= MIN_VOTES && voteRate >= MIN_VOTE_RATE);
    return { accepted, best: accepted ? best : null, queryHashes: total, queryHits };
  }
  return { match };
}
module.exports = { createFingerprintService };
