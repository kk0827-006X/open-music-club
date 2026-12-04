// 发现页接口适配：推荐歌单与搜索页共用播放模型，Session/CSRF 规则与音乐盲盒一致。
// 发现页只有 GET 请求，不需要 CSRF token。
import { safeCoverUrl, type SearchItem } from '../../shared/music.ts'

export type DiscoverSong = {
  key: string
  source: 'local' | 'netease'
  sourceId: string
  title: string
  artist: string
  album: string
  coverUrl: string | null
  durationMs: number
  duration: string
  style: string
  styleLabel: string
  reason: string
}

export type DiscoverGenre = { key: string; label: string; songs: DiscoverSong[] }

type Fetcher = (url: string, init?: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>

const ERRORS: Record<number, string> = {
  400: '推荐参数无效，请刷新后重试', 401: '登录已失效，请重新登录',
  403: '权限或安全校验失败，请刷新后重试', 404: '推荐接口不存在',
  429: '操作过于频繁，请稍后重试', 502: '音乐服务暂时不可用，请稍后重试',
}

export class DiscoverError extends Error {
  readonly status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

function formatDuration(durationMs: number): string {
  const seconds = Math.floor((durationMs || 0) / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

// 与搜索页/盲盒共用播放模型：封面走白名单，缺失字段回退可读文案。
export function toDiscoverSong(track: DiscoverSong): SearchItem {
  return {
    key: track.key, kind: 'song', source: track.source, sourceId: track.sourceId,
    title: track.title, artist: track.artist || '未知艺术家', album: track.album || '未归档',
    coverUrl: safeCoverUrl(track.coverUrl),
    duration: track.duration || formatDuration(track.durationMs),
    year: '—', description: track.reason || `${track.styleLabel}推荐`,
  }
}

type RawSong = {
  key?: string
  source?: 'local' | 'netease'
  sourceId?: string
  title?: string
  artist?: string
  album?: string
  coverUrl?: string | null
  durationMs?: number
  duration?: string
  style?: string
  styleLabel?: string
  reason?: string
}

// 服务端字段做一次收口：key 缺失时按来源拼出与播放器一致的标识。
function normalizeSong(raw: RawSong, index: number): DiscoverSong {
  const source = raw.source === 'local' ? 'local' : 'netease'
  const sourceId = String(raw.sourceId ?? '')
  const durationMs = Number.isFinite(raw.durationMs) ? Number(raw.durationMs) : 0
  return {
    key: raw.key || `${source}:${source === 'local' ? '' : 'song:'}${sourceId || index}`,
    source, sourceId,
    title: String(raw.title ?? '未知曲目'),
    artist: String(raw.artist ?? ''),
    album: String(raw.album ?? ''),
    coverUrl: typeof raw.coverUrl === 'string' ? raw.coverUrl : null,
    durationMs, duration: raw.duration || formatDuration(durationMs),
    style: String(raw.style ?? 'other'),
    styleLabel: String(raw.styleLabel ?? '综合'),
    reason: String(raw.reason ?? ''),
  }
}

export function createDiscoverClient(fetcher: Fetcher = globalThis.fetch.bind(globalThis)) {
  const request = async <T>(url: string): Promise<T> => {
    let response
    try {
      response = await fetcher(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
    } catch { throw new DiscoverError('无法连接服务器，请稍后重试', 0) }
    if (!response.ok) throw new DiscoverError(ERRORS[response.status] || '推荐读取失败，请稍后重试', response.status)
    try { return await response.json() as T } catch { throw new DiscoverError('服务器响应异常，请稍后重试', 0) }
  }

  const toSongs = (payload: { songs?: RawSong[] }, limit: number): DiscoverSong[] =>
    (Array.isArray(payload.songs) ? payload.songs : []).slice(0, limit).map(normalizeSong)

  return {
    newSongs: async (limit = 12) => toSongs(await request<{ songs: RawSong[] }>(`/api/me/discover/new-songs?limit=${limit}`), limit),
    guess: async (limit = 8) => toSongs(await request<{ songs: RawSong[] }>(`/api/me/discover/guess?limit=${limit}`), limit),
    genres: async (keys: string[], limit = 6) => {
      const payload = await request<{ genres: Array<{ key: string; label: string; songs: RawSong[] }> }>(
        `/api/me/discover/genres?keys=${encodeURIComponent(keys.join(','))}&limit=${limit}`,
      )
      const genres = Array.isArray(payload.genres) ? payload.genres : []
      return genres.map((genre) => ({
        key: String(genre.key ?? ''), label: String(genre.label ?? ''),
        songs: (Array.isArray(genre.songs) ? genre.songs : []).slice(0, limit).map(normalizeSong),
      }))
    },
  }
}

export type DiscoverClient = ReturnType<typeof createDiscoverClient>
