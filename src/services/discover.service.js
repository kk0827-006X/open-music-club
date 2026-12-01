// 发现页推荐业务：新歌速递、猜你喜欢（基于最近播放的相似歌曲）、曲风推荐、歌手库。
// 数据来自网易云公开接口；任何一路失败都降级到下一路，最终返回空列表而非报错，
// 保证推荐板块永远能渲染出可读的空态。
const { STYLES, styleOfGenre } = require('./blindBox.service')

const STYLE_BY_KEY = new Map(STYLES.filter((style) => style.key !== 'other').map((style) => [style.key, style]))

// 歌手分类：网易云 artist/list 用数字编码，接口对外用可读的英文 key。
const ARTIST_AREAS = Object.freeze({ all: -1, cn: 7, us: 96, jp: 8, kr: 16 })
const ARTIST_TYPES = Object.freeze({ all: -1, male: 1, female: 2, band: 3 })
const ARTIST_AREA_LABEL = Object.freeze({ all: '', cn: '华语', us: '欧美', jp: '日本', kr: '韩国' })
const ARTIST_TYPE_LABEL = Object.freeze({ all: '', male: '男歌手', female: '女歌手', band: '组合' })
const ARTIST_LETTER = /^[a-z]$/i

class DiscoverError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

function safeCover(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      !(url.hostname === 'music.126.net' || url.hostname.endsWith('.music.126.net'))) return null
    url.protocol = 'https:'
    return url.href
  } catch {
    return null
  }
}

// 数量参数收口：非正整数或超上限时回落到默认值，避免把异常 limit 转给上游。
function filterLimit(value, fallback, maximum) {
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, maximum) : fallback
}

function artistNames(value) {
  if (!Array.isArray(value)) return []
  return value.map((artist) => (typeof artist?.name === 'string' ? artist.name.trim() : '')).filter(Boolean)
}

// 歌曲字段存在两套协议：al/ar/dt（新）与 album/artists/duration（旧）。
function neteaseSong(song, styleKey, reason) {
  if (!song || !Number.isSafeInteger(song.id) || typeof song.name !== 'string') return null
  const album = typeof song.al === 'object' && song.al !== null ? song.al
    : typeof song.album === 'object' && song.album !== null ? song.album : null
  const duration = Number.isSafeInteger(song.dt) ? song.dt
    : Number.isSafeInteger(song.duration) ? song.duration : 0
  const style = STYLE_BY_KEY.get(styleKey)
  return {
    source: 'netease',
    sourceId: String(song.id),
    title: song.name,
    artist: artistNames(song.ar).concat(artistNames(song.artists)).join('、') || '未知艺术家',
    album: typeof album?.name === 'string' && album.name ? album.name : '未归档',
    coverUrl: safeCover(album?.picUrl || song.picUrl),
    durationMs: Math.max(0, duration),
    style: style ? style.key : 'other',
    styleLabel: style ? style.label : '综合',
    reason,
  }
}

// 推荐新音乐接口的数据形状：外层是歌单卡片，真正的歌曲在 item.song 里。
function personalizedNewsongItem(item, reason) {
  if (!item || typeof item !== 'object') return null
  const song = typeof item.song === 'object' && item.song !== null ? item.song : item
  const normalized = neteaseSong(
    { ...song, name: typeof song.name === 'string' && song.name ? song.name : item.name, id: song.id ?? item.id },
    null,
    reason,
  )
  if (normalized && !normalized.coverUrl && typeof item.picUrl === 'string') {
    normalized.coverUrl = safeCover(item.picUrl)
  }
  return normalized
}

function uniqSongs(songs) {
  const seen = new Set()
  return songs.filter((song) => {
    if (!song) return false
    const key = song.sourceId
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// 歌手归一化：不同接口给的字段不完全一致（picUrl / img1v1Url / coverUrl），
// 头像同样走封面白名单，缺失时前端用「首字母 + 渐变」占位。
function neteaseArtist(raw, meta = {}) {
  if (!raw || !Number.isSafeInteger(raw.id) || typeof raw.name !== 'string' || !raw.name.trim()) return null
  const alias = Array.isArray(raw.alias)
    ? raw.alias.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim())
    : []
  return {
    id: String(raw.id),
    name: raw.name.trim(),
    coverUrl: safeCover(raw.picUrl || raw.img1v1Url || raw.coverUrl),
    alias: alias.slice(0, 2),
    region: meta.region || '',
    kind: meta.kind || '',
    musicSize: Number.isSafeInteger(raw.musicSize) ? Math.max(0, raw.musicSize) : 0,
    albumSize: Number.isSafeInteger(raw.albumSize) ? Math.max(0, raw.albumSize) : 0,
    fansCount: Number.isSafeInteger(raw.fansCount) ? Math.max(0, raw.fansCount) : 0,
    briefDesc: typeof raw.briefDesc === 'string' ? raw.briefDesc.trim() : '',
  }
}

async function callModule(neteaseService, moduleName, parameters) {
  return neteaseService.call(moduleName, parameters)
}

function createDiscoverService({ database, neteaseService }) {
  // 最近播放的网易云歌曲（去重），作为「猜你喜欢」的种子。
  function recentSeeds(userId, limit = 3) {
    try {
      return database.prepare(
        `SELECT source_id AS sourceId, title FROM playback_events
         WHERE user_id = ? AND source = 'netease'
         GROUP BY source_id ORDER BY MAX(played_at) DESC LIMIT ?`,
      ).all(userId, limit)
    } catch {
      return []
    }
  }

  async function newSongs(limit) {
    // 一路：推荐新音乐（编辑精选）；二路：新歌速递（按地区全量）。
    try {
      const body = await callModule(neteaseService, 'personalizedNewsong', { limit })
      const items = Array.isArray(body?.data) ? body.data : []
      const songs = uniqSongs(items.map((item) => personalizedNewsongItem(item, '最近上架的新歌')))
      if (songs.length) return songs.slice(0, limit)
    } catch { /* 降级到 topSong */ }
    try {
      const body = await callModule(neteaseService, 'topSong', { type: 0 })
      const items = Array.isArray(body?.data) ? body.data : []
      return uniqSongs(items.map((song) => neteaseSong(song, null, '最近上架的新歌'))).slice(0, limit)
    } catch {
      return []
    }
  }

  async function guess(limit, userId) {
    const seeds = recentSeeds(userId)
    if (seeds.length) {
      const collected = []
      // 最多取两个种子做相似推荐，合并去重后补足数量。
      for (const seed of seeds.slice(0, 2)) {
        try {
          const body = await callModule(neteaseService, 'simiSong', { id: seed.sourceId, limit })
          const songs = Array.isArray(body?.songs) ? body.songs : []
          collected.push(...songs.map((song) => neteaseSong(song, null, `和你常听的《${seed.title}》很像`)))
        } catch { /* 单个种子失败不阻断 */ }
      }
      const merged = uniqSongs(collected).slice(0, limit)
      if (merged.length) return merged
    }
    // 没有听歌记录或相似接口都失败：退回新歌池，理由换成口味说明。
    try {
      const fallback = await newSongs(limit)
      return fallback.map((song) => ({ ...song, reason: '根据大家的听歌热度挑选' }))
    } catch {
      return []
    }
  }

  function validateStyleKeys(keys) {
    const requested = (typeof keys === 'string' ? keys : '')
      .split(',').map((key) => key.trim()).filter(Boolean)
    if (!requested.length) return []
    const invalid = requested.find((key) => !STYLE_BY_KEY.has(key))
    if (invalid) throw new DiscoverError(`曲风参数无效：${invalid}`)
    return [...new Set(requested)].slice(0, 4)
  }

  async function genreSongs(key, limit) {
    const style = STYLE_BY_KEY.get(key)
    if (!style || !style.keywords.length) return []
    try {
      const body = await callModule(neteaseService, 'search', {
        keywords: style.keywords[0], type: 1, limit,
      })
      const items = Array.isArray(body?.result?.songs) ? body.result.songs : []
      return uniqSongs(items.map((song) => neteaseSong(song, key, `因为你常听「${style.label}」`))).slice(0, limit)
    } catch {
      return []
    }
  }

  async function genres(keys, limit) {
    const validated = validateStyleKeys(keys)
    if (!validated.length) throw new DiscoverError('keys 不能为空')
    const results = await Promise.all(validated.map(async (key) => ({
      key,
      label: STYLE_BY_KEY.get(key).label,
      songs: await genreSongs(key, limit),
    })))
    return results
  }

  // 歌手分类参数：非法值一律回落到「全部」，不因为前端传错就整页报错。
  function normalizeArtistFilter(value, table, fallback = 'all') {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(table, value) ? value : fallback
  }

  // 热门歌手：只在没有筛选条件时展示，失败就整块消失，不影响列表。
  async function popularArtists(limit = 8) {
    const size = filterLimit(limit, 8, 20)
    try {
      const body = await callModule(neteaseService, 'topArtists', { limit: size })
      const items = Array.isArray(body?.artists) ? body.artists : []
      const list = items.map((item) => neteaseArtist(item, {})).filter(Boolean).slice(0, size)
      return { artists: list }
    } catch {
      return { artists: [] }
    }
  }

  async function artists(options = {}) {
    const area = normalizeArtistFilter(options.area, ARTIST_AREAS)
    const type = normalizeArtistFilter(options.type, ARTIST_TYPES)
    const initial = ARTIST_LETTER.test(String(options.initial ?? '')) ? String(options.initial).toUpperCase() : ''
    const limit = filterLimit(options.limit, 24, 60)
    const offset = Number.isSafeInteger(options.offset) && options.offset > 0 ? options.offset : 0
    const keyword = typeof options.keyword === 'string' ? options.keyword.trim().slice(0, 40) : ''
    const meta = { region: ARTIST_AREA_LABEL[area], kind: ARTIST_TYPE_LABEL[type] }

    // 搜索走歌手搜索接口（type=100），比本地过滤已加载列表更准。
    if (keyword) {
      try {
        const body = await callModule(neteaseService, 'search', { keywords: keyword, type: 100, limit })
        const items = Array.isArray(body?.result?.artists) ? body.result.artists : []
        const list = items.map((item) => neteaseArtist(item, meta)).filter(Boolean)
        return { artists: list, total: list.length, more: false, degraded: false }
      } catch {
        return { artists: [], total: 0, more: false, degraded: true }
      }
    }

    // 主路：歌手分类列表，支持地区 / 类别 / 首字母三向筛选和分页。
    try {
      const parameters = {
        area: ARTIST_AREAS[area],
        type: ARTIST_TYPES[type],
        limit,
        offset,
        total: true,
      }
      if (initial) parameters.initial = initial
      const body = await callModule(neteaseService, 'artistList', parameters)
      const items = Array.isArray(body?.artists) ? body.artists : []
      const list = items.map((item) => neteaseArtist(item, meta)).filter(Boolean)
      // 空列表是合法结果（该首字母下确实没有歌手），不做降级，避免返回不相关的人。
      return {
        artists: list,
        total: Number.isSafeInteger(body?.total) ? body.total : list.length,
        more: Boolean(body?.more),
        degraded: false,
      }
    } catch { /* 降级到热门歌手 */ }

    // 降级：热门歌手做本地过滤（首字母按名字前缀匹配，中西文都适用），并标记分类失效。
    try {
      const body = await callModule(neteaseService, 'topArtists', { limit: 100 })
      const items = Array.isArray(body?.artists) ? body.artists : []
      const pool = items
        .map((item) => neteaseArtist(item, { region: '', kind: '' }))
        .filter(Boolean)
        .filter((artist) => !initial || artist.name.toUpperCase().startsWith(initial))
      return { artists: pool.slice(offset, offset + limit), total: pool.length, more: false, degraded: true }
    } catch {
      return { artists: [], total: 0, more: false, degraded: true }
    }
  }

  async function artistDetail(id) {
    if (!/^[1-9]\d*$/.test(String(id))) throw new DiscoverError('歌手 id 无效')
    const artistId = String(id)
    const [songsSettled, similarSettled, profileSettled] = await Promise.allSettled([
      callModule(neteaseService, 'artistSongs', { id: artistId, limit: 5, order: 'hot' }),
      callModule(neteaseService, 'simiArtist', { id: artistId }),
      callModule(neteaseService, 'artistDetail', { id: artistId }),
    ])

    const rawSongs = songsSettled.status === 'fulfilled' && Array.isArray(songsSettled.value?.songs)
      ? songsSettled.value.songs : []
    const songs = rawSongs
      .map((song) => neteaseSong(song, null, '这位歌手的热门单曲'))
      .filter(Boolean)
      .slice(0, 5)

    // 歌手资料优先用资料接口；挂了就从歌曲的 ar[0] 兜底，保证详情页至少有名字和头像。
    let artist = profileSettled.status === 'fulfilled'
      ? neteaseArtist(profileSettled.value?.data ?? profileSettled.value, {})
      : null
    if (!artist) {
      const head = rawSongs
        .map((song) => (Array.isArray(song?.ar) ? song.ar[0] : null))
        .find((item) => item && String(item.id) === artistId)
      if (head) artist = neteaseArtist(head, {})
    }
    if (!artist && songs.length) {
      artist = {
        id: artistId, name: songs[0].artist.split('、')[0] || '未知歌手',
        coverUrl: null, alias: [], region: '', kind: '',
        musicSize: 0, albumSize: 0, fansCount: 0, briefDesc: '',
      }
    }

    const rawSimilar = similarSettled.status === 'fulfilled' && Array.isArray(similarSettled.value?.artists)
      ? similarSettled.value.artists : []
    const similar = rawSimilar
      .map((item) => neteaseArtist(item, {}))
      .filter(Boolean)
      .filter((item) => item.id !== artistId)
      .slice(0, 6)

    return { artist, songs, similar }
  }

  return { newSongs, guess, genres, artists, popularArtists, artistDetail }
}

module.exports = {
  ARTIST_AREAS,
  ARTIST_TYPES,
  DiscoverError,
  createDiscoverService,
  neteaseArtist,
  neteaseSong,
  styleOfGenre,
}
