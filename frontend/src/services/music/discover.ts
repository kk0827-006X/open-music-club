import { FALLBACK_COVER, type MusicItem } from '../../shared/music.ts';
import {
  createPersonalLibraryClient,
  toPersonalSong,
  type PersonalTrack,
} from './personal-library.ts';
import {
  completeNeteaseSongCovers,
  fetchLocalSearchItems,
  toNeteaseSearchItems,
  type SearchFetcher,
} from './search.ts';

const GENRES = [
  { key: 'pop', label: '流行', keyword: '华语流行' },
  { key: 'rock', label: '摇滚', keyword: '摇滚' },
  { key: 'jazz', label: '爵士', keyword: '爵士' },
  { key: 'folk', label: '民谣', keyword: '民谣' },
] as const;
const GENRE_LIMIT = 10;
const LATEST_LIMIT = 12;
const RECOMMENDATION_LIMIT = 30;

type DiscoverGenre = { key: string; label: string; tracks: MusicItem[] };
export type DiscoverFeed = { latest: MusicItem[]; forYou: MusicItem[]; genres: DiscoverGenre[] };
type ReadRecent = (signal?: AbortSignal) => Promise<PersonalTrack[]>;

export function uniqueDiscoverSongs(items: readonly MusicItem[]): MusicItem[] {
  const songs = new Map<string, MusicItem>();
  for (const item of items) {
    if (item.kind !== 'song') continue;
    const key = `${item.source}:${item.sourceId}`;
    const previous = songs.get(key);
    if (!previous || (previous.coverUrl === FALLBACK_COVER && item.coverUrl !== FALLBACK_COVER)) {
      songs.set(key, item.key === key ? item : { ...item, key });
    }
  }
  return [...songs.values()];
}

function sortByRecentArtists(candidates: MusicItem[], recent: MusicItem[]): MusicItem[] {
  const artistNames = (song: MusicItem) =>
    song.artist
      .split('、')
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name && name !== '未知艺术家');
  const recentArtists = new Set(recent.flatMap(artistNames));
  const alreadyPlayed = new Set(recent.map(({ key }) => key));

  return candidates
    .map((song) => ({
      song,
      played: Number(alreadyPlayed.has(song.key)),
      matches: artistNames(song).filter((name) => recentArtists.has(name)).length,
    }))
    .sort((left, right) => left.played - right.played || right.matches - left.matches)
    .slice(0, RECOMMENDATION_LIMIT)
    .map(({ song }) => song);
}

export function createDiscoverClient(
  fetcher: SearchFetcher = globalThis.fetch.bind(globalThis),
  recentPlayed: ReadRecent = createPersonalLibraryClient((url, options) =>
    fetcher(url, {
      ...options,
      credentials: 'same-origin',
      signal: options?.signal ?? undefined,
    }),
  ).recentPlayed,
) {
  async function genreSongs(keyword: string, signal?: AbortSignal): Promise<MusicItem[]> {
    const query = new URLSearchParams({ keywords: keyword, type: '1', limit: String(GENRE_LIMIT) });
    const response = await fetcher(`/api/netease/search?${query}`, {
      credentials: 'same-origin',
      signal,
    });
    if (!response.ok) throw new Error('推荐搜索暂时不可用');
    const body = await response.json();
    if (!body || typeof body !== 'object' || !('code' in body) || body.code !== 200)
      throw new Error('推荐搜索暂时不可用');
    return uniqueDiscoverSongs(toNeteaseSearchItems(body, 'song')).slice(0, GENRE_LIMIT);
  }

  async function load(signal?: AbortSignal): Promise<DiscoverFeed> {
    let availableSources = 0;
    async function available(get: () => Promise<MusicItem[]>): Promise<MusicItem[]> {
      signal?.throwIfAborted();
      try {
        const items = await get();
        signal?.throwIfAborted();
        availableSources += 1;
        return items;
      } catch {
        signal?.throwIfAborted();
        return [];
      }
    }

    const [local, recent, searchedGenres] = await Promise.all([
      available(() => fetchLocalSearchItems(fetcher, signal)),
      available(async () => {
        const tracks = await recentPlayed(signal);
        if (!Array.isArray(tracks)) throw new Error('最近播放暂时不可用');
        return tracks.filter((track) => track?.playable).map(toPersonalSong);
      }),
      Promise.all(
        GENRES.map(async ({ key, label, keyword }) => ({
          key,
          label,
          tracks: await available(() => genreSongs(keyword, signal)),
        })),
      ),
    ]);
    if (!availableSources) throw new Error('推荐暂时无法加载');
    const netease = await completeNeteaseSongCovers(
      uniqueDiscoverSongs(searchedGenres.flatMap(({ tracks }) => tracks)),
      fetcher,
      signal,
    );
    const neteaseByKey = new Map(netease.map((song) => [song.key, song]));
    const genres = searchedGenres
      .filter(({ tracks }) => tracks.length)
      .map(({ key, label, tracks }) => ({
        key,
        label,
        tracks: tracks.map((song) => neteaseByKey.get(song.key) ?? song),
      }));
    const localSongs = uniqueDiscoverSongs(local);
    const forYou = sortByRecentArtists(
      uniqueDiscoverSongs([...netease, ...localSongs, ...recent]),
      recent,
    );
    return { latest: localSongs.slice(0, LATEST_LIMIT), forYou, genres };
  }

  return { load };
}

export type DiscoverClient = ReturnType<typeof createDiscoverClient>;
