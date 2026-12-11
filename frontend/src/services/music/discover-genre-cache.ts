import { FALLBACK_COVER, safeCoverUrl, type MusicItem } from '../../shared/music.ts';

type GenreStorage = Pick<Storage, 'getItem' | 'setItem'>;
type CacheEntry = { at: number; tracks: MusicItem[] };

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CACHE_PREFIX = 'omc.discover.genres.v1.';

function browserStorage(): GenreStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

function readTrack(value: unknown): MusicItem | null {
  const track = value as Partial<MusicItem> | null;
  if (
    track?.source !== 'netease' ||
    track.kind !== 'song' ||
    typeof track.sourceId !== 'string' ||
    !/^[1-9]\d*$/.test(track.sourceId) ||
    typeof track.title !== 'string' ||
    !track.title.trim()
  )
    return null;

  const coverUrl = safeCoverUrl(track.coverUrl);
  return {
    key: `netease:${track.sourceId}`,
    kind: 'song',
    source: 'netease',
    sourceId: track.sourceId,
    title: track.title,
    artist: typeof track.artist === 'string' ? track.artist : '未知艺术家',
    album: typeof track.album === 'string' ? track.album : '—',
    ...(typeof track.albumId === 'string' && /^[1-9]\d*$/.test(track.albumId)
      ? { albumId: track.albumId }
      : {}),
    coverUrl: coverUrl.startsWith('https://') ? coverUrl : FALLBACK_COVER,
    duration: typeof track.duration === 'string' ? track.duration : '',
    year: typeof track.year === 'string' ? track.year : '',
    description: typeof track.description === 'string' ? track.description : '',
  };
}

export function createDiscoverGenreCache(limit: number, storage = browserStorage()) {
  function read(style: string): CacheEntry | null {
    try {
      const stored = storage?.getItem(CACHE_PREFIX + style);
      if (!stored) return null;
      const entry = JSON.parse(stored) as Partial<CacheEntry> | null;
      if (
        typeof entry?.at !== 'number' ||
        !Number.isSafeInteger(entry.at) ||
        entry.at > Date.now() ||
        Date.now() - entry.at > MAX_AGE_MS ||
        !Array.isArray(entry.tracks)
      )
        return null;
      const tracks = entry.tracks.slice(0, limit).map(readTrack);
      if (tracks.some((track) => !track)) return null;
      return { at: entry.at, tracks: tracks.filter((track) => track !== null) };
    } catch {
      return null;
    }
  }

  function write(style: string, at: number, tracks: MusicItem[]) {
    try {
      if ((read(style)?.at ?? 0) > at) return;
      storage?.setItem(
        CACHE_PREFIX + style,
        JSON.stringify({ at, tracks: tracks.slice(0, limit) }),
      );
    } catch {
      // 禁用存储或达到配额时，仍可使用本次请求的结果。
    }
  }

  return { read, write };
}
