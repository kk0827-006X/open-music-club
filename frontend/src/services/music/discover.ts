import { FALLBACK_COVER, type MusicItem } from '../../shared/music.ts';
import { createDiscoverGenreCache } from './discover-genre-cache.ts';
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
  { key: 'pop', label: '流行' },
  { key: 'rock', label: '摇滚' },
  { key: 'jazz', label: '爵士' },
  { key: 'folk', label: '民谣' },
  { key: 'hip-hop', label: '嘻哈说唱' },
  { key: 'electronic', label: '电子' },
  { key: 'rnb', label: 'R&B' },
  { key: 'chinese-style', label: '国风' },
  { key: 'classical', label: '古典' },
  { key: 'anime', label: '二次元' },
  { key: 'light-music', label: '轻音乐' },
  { key: 'country', label: '乡村' },
  { key: 'metal', label: '金属' },
  { key: 'blues', label: '蓝调' },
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
  genreCache = createDiscoverGenreCache(GENRE_LIMIT),
) {
  async function genreSongs(style: string, signal?: AbortSignal): Promise<MusicItem[]> {
    const query = new URLSearchParams({ style, limit: String(GENRE_LIMIT) });
    const response = await fetcher(`/api/netease/style/songs?${query}`, {
      credentials: 'same-origin',
      signal,
    });
    if (!response.ok) throw new Error('网易云曲风暂时不可用');
    const body = (await response.json()) as { code?: number; data?: { songs?: unknown } } | null;
    if (body?.code !== 200 || !Array.isArray(body.data?.songs))
      throw new Error('网易云曲风暂时不可用');
    const result = { songs: body.data.songs };
    return uniqueDiscoverSongs(toNeteaseSearchItems({ result }, 'song')).slice(0, GENRE_LIMIT);
  }

  async function load(
    signal?: AbortSignal,
    onProgress?: (feed: DiscoverFeed) => void,
  ): Promise<DiscoverFeed> {
    signal?.throwIfAborted();
    const refreshStarted = Date.now();
    let availableSources = 0;
    let local: MusicItem[] = [];
    let recent: MusicItem[] = [];
    const genreTracks = new Map<string, MusicItem[]>();
    const refreshed = new Set<string>();
    for (const { key } of GENRES) {
      const cached = genreCache.read(key);
      if (cached?.tracks.length) genreTracks.set(key, cached.tracks);
    }

    function readGenres(): DiscoverGenre[] {
      return GENRES.flatMap(({ key, label }) => {
        const tracks = genreTracks.get(key);
        return tracks?.length ? [{ key, label, tracks }] : [];
      });
    }

    function buildFeed(genres: DiscoverGenre[], netease: MusicItem[]): DiscoverFeed {
      const localSongs = uniqueDiscoverSongs(local);
      const forYou = sortByRecentArtists(
        uniqueDiscoverSongs([...netease, ...localSongs, ...recent]),
        recent,
      );
      return { latest: localSongs.slice(0, LATEST_LIMIT), forYou, genres };
    }

    function publish() {
      if (!onProgress) return;
      const genres = readGenres();
      onProgress(
        buildFeed(
          genres,
          genres.flatMap(({ tracks }) => tracks),
        ),
      );
    }

    async function receive(get: () => Promise<MusicItem[]>, store: (tracks: MusicItem[]) => void) {
      signal?.throwIfAborted();
      let tracks: MusicItem[];
      try {
        tracks = await get();
      } catch {
        signal?.throwIfAborted();
        return;
      }
      signal?.throwIfAborted();
      availableSources += 1;
      store(tracks);
    }

    if (genreTracks.size) publish();

    await Promise.all([
      receive(
        () => fetchLocalSearchItems(fetcher, signal),
        (tracks) => {
          local = tracks;
          if (tracks.length) publish();
        },
      ),
      receive(
        async () => {
          const tracks = await recentPlayed(signal);
          if (!Array.isArray(tracks)) throw new Error('最近播放暂时不可用');
          return tracks.filter((track) => track?.playable).map(toPersonalSong);
        },
        (tracks) => {
          recent = tracks;
          if (tracks.length) publish();
        },
      ),
      ...GENRES.map(({ key }) =>
        receive(
          () => genreSongs(key, signal),
          (tracks) => {
            const hadTracks = genreTracks.has(key);
            if (tracks.length) genreTracks.set(key, tracks);
            else genreTracks.delete(key);
            refreshed.add(key);
            genreCache.write(key, refreshStarted, tracks);
            if (tracks.length || hadTracks) publish();
          },
        ),
      ),
    ]);
    if (!availableSources && !genreTracks.size) throw new Error('推荐暂时无法加载');

    const genres = readGenres();
    const netease = uniqueDiscoverSongs(genres.flatMap(({ tracks }) => tracks));
    if (!refreshed.size) return buildFeed(genres, netease);
    const freshKeys = new Set(
      genres
        .filter(({ key }) => refreshed.has(key))
        .flatMap(({ tracks }) => tracks.map((song) => song.key)),
    );
    const filled = await completeNeteaseSongCovers(
      netease.filter(({ key }) => freshKeys.has(key)),
      fetcher,
      signal,
    );
    const filledByKey = new Map(filled.map((song) => [song.key, song]));
    const updatedGenres = genres.map((genre) => {
      const tracks = genre.tracks.map((song) => filledByKey.get(song.key) ?? song);
      if (refreshed.has(genre.key) && tracks.some((song, index) => song !== genre.tracks[index])) {
        genreCache.write(genre.key, refreshStarted, tracks);
      }
      return { ...genre, tracks };
    });
    return buildFeed(
      updatedGenres,
      netease.map((song) => filledByKey.get(song.key) ?? song),
    );
  }

  return { load };
}

export type DiscoverClient = ReturnType<typeof createDiscoverClient>;
