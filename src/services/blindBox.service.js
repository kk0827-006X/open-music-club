// 音乐盲盒业务规则：风格标签映射、随机抽样、抽取记录、收藏与榜单。
// 曲库由「本地音乐（genre 元数据打标）」与「网易云风格标签缓存」组成，两者保持独立来源。
const repository = require('../db/blindBox');
const { sanitizeCoverUrl } = require('./footprint.service');

const CACHE_TTL = 24 * 60 * 60 * 1000;
const RETRY_COOLDOWN = 5 * 60 * 1000;
const POOL_TARGET = 30;
const MAX_BOX_SIZE = 5;
const MAX_STYLES_PER_REFRESH = 2;

// 风格标签是全站唯一配置：label 展示，keywords 用于网易云候选检索，genres 用于本地音乐元数据匹配。
const STYLES = [
  {
    key: 'pop',
    label: '流行',
    keywords: ['华语流行', '流行'],
    genres: ['pop', '流行', 'mandopop', 'cantopop', 'j-pop', 'k-pop', 'city pop'],
  },
  {
    key: 'jazz',
    label: '爵士',
    keywords: ['爵士'],
    genres: ['jazz', '爵士', 'bossa nova', 'swing', 'smooth jazz'],
  },
  {
    key: 'rock',
    label: '摇滚',
    keywords: ['摇滚'],
    genres: ['rock', '摇滚', 'punk', '朋克', 'metal', '金属', 'grunge', 'indie'],
  },
  {
    key: 'electronic',
    label: '电子',
    keywords: ['电子'],
    genres: [
      'electronic',
      'electronica',
      'edm',
      'house',
      'techno',
      'trance',
      'synth',
      '电子',
      '电音',
    ],
  },
  {
    key: 'folk',
    label: '民谣',
    keywords: ['民谣'],
    genres: ['folk', '民谣', 'acoustic', 'country', 'singer-songwriter'],
  },
  {
    key: 'classical',
    label: '古典',
    keywords: ['古典'],
    genres: ['classical', '古典', 'baroque', 'opera', 'symphony', 'orchestra', 'chamber'],
  },
  {
    key: 'hiphop',
    label: '说唱',
    keywords: ['说唱'],
    genres: ['hip hop', 'hip-hop', 'hiphop', 'rap', '说唱', 'trap', '嘻哈'],
  },
  {
    key: 'rnb',
    label: 'R&B',
    keywords: ['R&B'],
    genres: ['r&b', 'rnb', 'soul', 'neo soul', '节奏布鲁斯'],
  },
  { key: 'other', label: '综合', keywords: [], genres: [] },
];
const FALLBACK_STYLE = STYLES[STYLES.length - 1];
const SEARCHABLE_STYLES = STYLES.filter((style) => style.keywords.length > 0);
const STYLE_BY_KEY = new Map([
  ['all', { key: 'all', label: '全部', keywords: [], genres: [] }],
  ...STYLES.map((style) => [style.key, style]),
]);

class BlindBoxError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function normalizeGenre(value) {
  return typeof value === 'string' ? value.trim().toLocaleLowerCase() : '';
}

// 一个音频可能带多个风格（"Jazz; Vocal"），按首次命中的标签归档，未知风格进入「综合」。
function styleOfGenre(genre) {
  const text = normalizeGenre(genre);
  if (!text) return FALLBACK_STYLE;
  for (const style of STYLES) {
    if (style.genres.some((token) => text.includes(token))) return style;
  }
  return FALLBACK_STYLE;
}

function styleOfKey(key) {
  return STYLE_BY_KEY.get(typeof key === 'string' ? key.trim() : '') || null;
}

function neteaseCover(value) {
  const coverUrl = sanitizeCoverUrl(value);
  return coverUrl?.startsWith('https://') ? coverUrl : null;
}

function localItem(row) {
  return {
    source: 'local',
    sourceId: String(row.id),
    style: styleOfGenre(row.genre).key,
    title: row.title,
    artist: row.artist,
    album: row.album,
    coverUrl: row.cover_path ? `/api/local/music/${row.id}/cover` : null,
    durationMs: row.duration_ms,
  };
}

// 搜索接口存在两套字段形状：新协议 ar/al/dt，旧协议 artists/album/duration。
// 与前端 search.ts 的归一化保持同一契约，缺失时回退，避免歌手变「未知艺术家」。
function artistNames(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((artist) => (typeof artist?.name === 'string' ? artist.name.trim() : ''))
    .filter(Boolean);
}

function neteaseItem(song, style) {
  if (!Number.isSafeInteger(song?.id) || song.id <= 0 || typeof song.name !== 'string') return null;
  const album =
    typeof song.al === 'object' && song.al !== null
      ? song.al
      : typeof song.album === 'object' && song.album !== null
        ? song.album
        : null;
  const duration = Number.isSafeInteger(song.dt)
    ? song.dt
    : Number.isSafeInteger(song.duration)
      ? song.duration
      : 0;
  return {
    source: 'netease',
    sourceId: String(song.id),
    style,
    title: song.name,
    artist:
      [...new Set([...artistNames(song.ar), ...artistNames(song.artists)])].join('、') ||
      '未知艺术家',
    album: typeof album?.name === 'string' && album.name ? album.name : null,
    coverUrl: neteaseCover(album?.picUrl),
    durationMs: Math.max(0, duration),
  };
}

const trackKey = (track) => `${track.source}:${track.sourceId}`;
// 对外 key 与搜索页保持一致：网易云用 netease:song:<id>，本地用 local:<id>，队列去重才能命中同一首。
const publicKey = (track) =>
  track.source === 'netease' ? `netease:song:${track.sourceId}` : `local:${track.sourceId}`;

function uniqueTracks(tracks) {
  const unique = new Map();
  for (const track of tracks) {
    const key = trackKey(track);
    const existing = unique.get(key);
    if (!existing || (!existing.coverUrl && track.coverUrl)) unique.set(key, track);
  }
  return [...unique.values()];
}

function randomIndex(random, size) {
  const value = Number(random());
  const normalized = Number.isFinite(value) ? Math.min(Math.max(value, 0), 0.999999999) : 0;
  return Math.floor(normalized * size);
}

// 部分 Fisher–Yates：只洗前 count 个位置，避免整库排序。上一箱抽过的歌在曲库足够时避开。
function sampleTracks(pool, count, random, exclude) {
  const unique = uniqueTracks(pool);
  const fresh = exclude.size ? unique.filter((track) => !exclude.has(trackKey(track))) : unique;
  const list = fresh.length >= count ? fresh : unique;
  const size = Math.min(count, list.length);
  for (let index = 0; index < size; index += 1) {
    const swap = index + randomIndex(random, list.length - index);
    const current = list[index];
    list[index] = list[swap];
    list[swap] = current;
  }
  return list.slice(0, size);
}

function readCount(value) {
  if (value === undefined || value === null) return 3;
  const count = typeof value === 'string' && /^[1-5]$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_BOX_SIZE) {
    throw new BlindBoxError(`抽取数量需在 1-${MAX_BOX_SIZE} 之间`);
  }
  return count;
}

function toTrackPayload(track) {
  const style = styleOfKey(track.style) || FALLBACK_STYLE;
  const seconds = Math.max(0, Math.floor((track.durationMs || 0) / 1000));
  return {
    key: publicKey(track),
    source: track.source,
    sourceId: track.sourceId,
    title: track.title,
    artist: track.artist,
    album: track.album || '未归档',
    coverUrl: track.coverUrl || null,
    durationMs: track.durationMs || 0,
    duration: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
    available: track.available,
    style: style.key,
    styleLabel: style.label,
  };
}

// 抽取记录按列名存库，读取时统一转成内部字段名，避免 key 或时长取到 undefined。
function fromDrawRow(row) {
  return {
    source: row.source,
    sourceId: row.source_id,
    style: row.style,
    title: row.title,
    artist: row.artist,
    album: row.album,
    coverUrl: row.cover_url,
    durationMs: row.duration_ms,
    available: Boolean(row.available),
  };
}

function toBox(draw, items, favorited) {
  const style = styleOfKey(draw.style) || FALLBACK_STYLE;
  return {
    id: draw.id,
    style: style.key,
    styleLabel: style.label,
    trackCount: draw.track_count,
    createdAt: draw.created_at,
    favorited,
    tracks: items.map((item) => toTrackPayload(fromDrawRow(item))),
  };
}

function createBlindBoxService({ database, neteaseService, random = Math.random, now = Date.now }) {
  const attempts = new Map();
  const refreshes = new Map();

  function loadPool(styleKey) {
    const locals = repository.listLocalTracks(database).map(localItem);
    const cached = repository.listCachedTracks(database, styleKey).map((row) => ({
      source: row.source,
      sourceId: row.source_id,
      style: row.style,
      title: row.title,
      artist: row.artist,
      album: row.album,
      coverUrl: row.cover_url,
      durationMs: row.duration_ms,
    }));
    if (styleKey === 'all') return [...locals, ...cached];
    return [...locals.filter((track) => track.style === styleKey), ...cached];
  }

  // 公共候选池只用游客身份刷新，不传入抽取者的用户 ID。播放时另按成员身份获取地址。
  // 只为本轮刷新获得的候选补封面，限制每次刷新最多一次详情调用。
  async function fillCovers(items) {
    const missing = items.filter((item) => !item.coverUrl);
    if (!missing.length) return;
    let body;
    try {
      body = await neteaseService.call('songDetail', {
        ids: missing.map((item) => item.sourceId).join(','),
      });
    } catch {
      return;
    }
    if (body?.code !== 200 || !Array.isArray(body.songs)) return;
    const covers = new Map(
      body.songs
        .filter(Boolean)
        .map((song) => [String(song.id), neteaseCover(song.al?.picUrl ?? song.album?.picUrl)]),
    );
    for (const item of missing) {
      item.coverUrl = covers.get(item.sourceId) || null;
    }
  }

  function canRefresh(key) {
    return !attempts.has(key) || now() - attempts.get(key) >= RETRY_COOLDOWN;
  }

  function isStale(latest) {
    return !latest || now() - latest >= CACHE_TTL;
  }

  async function reloadStyle(style) {
    let collected = [];
    for (const keyword of style.keywords) {
      let body;
      try {
        body = await neteaseService.call('search', {
          keywords: keyword,
          type: 1,
          limit: POOL_TARGET,
        });
      } catch {
        break;
      }
      if (body?.code !== 200 || !Array.isArray(body?.result?.songs)) continue;
      const candidates = body.result.songs
        .slice(0, POOL_TARGET)
        .map((song) => neteaseItem(song, style.key))
        .filter(Boolean);
      collected = uniqueTracks([...collected, ...candidates]).slice(0, POOL_TARGET);
      if (collected.length >= POOL_TARGET) break;
    }
    if (collected.length) {
      await fillCovers(collected);
      repository.saveCachedTracks(database, collected, now());
    }
  }

  function refresh(key, reload) {
    if (refreshes.has(key)) return refreshes.get(key);
    if (!canRefresh(key)) return undefined;
    attempts.set(key, now());
    const pending = reload().finally(() => refreshes.delete(key));
    refreshes.set(key, pending);
    return pending;
  }

  function ensureStyle(style) {
    if (!isStale(repository.latestCachedAt(database, style.key))) return undefined;
    return refresh(style.key, () => reloadStyle(style));
  }

  function ensurePool(style) {
    if (typeof neteaseService?.call !== 'function') return undefined;
    if (style.keywords.length) return ensureStyle(style);
    if (style.key !== 'all') return undefined;

    return refresh('all', async () => {
      // 分批覆盖最久未刷新的风格，避免每次进入「全部」都请求所有曲风。
      const due = SEARCHABLE_STYLES.map((entry) => ({
        entry,
        latest: repository.latestCachedAt(database, entry.key),
      }))
        .filter(
          ({ entry, latest }) =>
            isStale(latest) && (canRefresh(entry.key) || refreshes.has(entry.key)),
        )
        .sort(
          (a, b) =>
            a.latest - b.latest ||
            (attempts.get(a.entry.key) ?? -Infinity) - (attempts.get(b.entry.key) ?? -Infinity),
        )
        .slice(0, MAX_STYLES_PER_REFRESH);
      await Promise.all(due.map(({ entry }) => ensureStyle(entry)));
    });
  }

  function styles() {
    const pool = loadPool('all');
    const counts = new Map();
    for (const track of pool) counts.set(track.style, (counts.get(track.style) ?? 0) + 1);
    const total = uniqueTracks(pool).length;
    return {
      total,
      styles: [
        { key: 'all', label: '全部', count: total },
        ...STYLES.map((style) => ({
          key: style.key,
          label: style.label,
          count: counts.get(style.key) ?? 0,
        })),
      ],
    };
  }

  async function draw({ userId, style: styleKey, count }) {
    const style = styleOfKey(styleKey === undefined ? 'pop' : styleKey);
    if (!style) throw new BlindBoxError('风格标签无效');
    const size = readCount(count);
    await ensurePool(style);
    const pool = loadPool(style.key);
    if (pool.length === 0) throw new BlindBoxError('曲库里还没有可以抽取的歌曲', 409);
    const tracks = sampleTracks(
      pool,
      size,
      random,
      new Set(repository.lastDrawKeys(database, userId)),
    );
    const drawId = repository.recordDraw(database, { userId, style: style.key, tracks });
    const saved = repository.findDraw(database, userId, drawId);
    return toBox(saved, repository.listDrawItems(database, drawId), false);
  }

  function box(userId, drawId) {
    const saved = repository.findDraw(database, userId, drawId);
    if (!saved) throw new BlindBoxError('盲盒不存在', 404);
    return toBox(
      saved,
      repository.listDrawItems(database, drawId),
      repository.isFavorited(database, userId, drawId),
    );
  }

  function favorite(userId, drawId) {
    repository.addFavorite(database, userId, drawId);
    return box(userId, drawId);
  }

  function unfavorite(userId, drawId) {
    repository.removeFavorite(database, userId, drawId);
    return box(userId, drawId);
  }

  function favorites(userId, { limit = 12, offset = 0 } = {}) {
    const rows = repository.listFavoriteBoxes(database, userId, limit, offset);
    const boxes = rows.map((row) => {
      const items = repository.listDrawItems(database, row.id);
      const style = styleOfKey(row.style) || FALLBACK_STYLE;
      return {
        id: row.id,
        style: style.key,
        styleLabel: style.label,
        trackCount: row.track_count,
        createdAt: row.created_at,
        favoritedAt: row.favorited_at,
        covers: items
          .map((item) => item.cover_url)
          .filter(Boolean)
          .slice(0, 4),
        titles: items.slice(0, 3).map((item) => item.title),
      };
    });
    return { boxes, total: repository.countFavorites(database, userId) };
  }

  function ranking({ metric = 'favorite', style = 'all', limit = 8 } = {}) {
    if (!['favorite', 'draw'].includes(metric)) throw new BlindBoxError('榜单类型无效');
    const resolved = styleOfKey(style);
    if (!resolved) throw new BlindBoxError('风格标签无效');
    const size = Math.min(Math.max(Number.isSafeInteger(limit) ? limit : 8, 1), 20);
    const rows = repository.listRanking(database, { style: resolved.key, metric, limit: size });
    return {
      metric,
      style: resolved.key,
      styleLabel: resolved.label,
      entries: rows.map((row, index) => {
        const trackStyle = styleOfKey(row.style) || FALLBACK_STYLE;
        return {
          rank: index + 1,
          key: publicKey({ source: row.source, sourceId: row.source_id }),
          source: row.source,
          sourceId: row.source_id,
          title: row.title,
          artist: row.artist,
          coverUrl: row.cover_url || null,
          style: trackStyle.key,
          styleLabel: trackStyle.label,
          drawCount: row.draw_count,
          favoriteCount: row.favorite_count,
        };
      }),
    };
  }

  return { box, draw, favorite, favorites, ranking, styles, unfavorite };
}

module.exports = {
  BlindBoxError,
  STYLES,
  createBlindBoxService,
  sampleTracks,
  styleOfGenre,
};
