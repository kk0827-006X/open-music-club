import type { Track, TrackReference } from '../../shared/music.ts';
import { toPersonalSong } from './personal-library.ts';

export type BlindBoxStyle = { key: string; label: string; count: number };
type BlindBoxSong = TrackReference & {
  key: string;
  title: string;
  artist: string;
  coverUrl: string | null;
  style: string;
  styleLabel: string;
};
export type BlindBoxTrack = BlindBoxSong & {
  album: string;
  durationMs: number;
  duration: string;
  available?: boolean;
};
export type BlindBox = {
  id: number;
  style: string;
  styleLabel: string;
  trackCount: number;
  createdAt: string;
  favorited: boolean;
  tracks: BlindBoxTrack[];
};
export type BlindBoxSummary = {
  id: number;
  style: string;
  styleLabel: string;
  trackCount: number;
  createdAt: string;
  favoritedAt: string;
  covers: string[];
  titles: string[];
};
export type RankingEntry = BlindBoxSong & {
  rank: number;
  drawCount: number;
  favoriteCount: number;
};
export type RankingMetric = 'favorite' | 'draw';
type Fetcher = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

const BASE_PATH = '/api/me/blind-box';
const ERRORS: Partial<Record<number, string>> = {
  400: '提交内容无效，请检查后重试',
  401: '登录已失效，请重新登录',
  403: '权限或安全校验失败，请刷新后重试',
  404: '这个盲盒已经不在了',
  409: '曲库里还没有可以抽取的歌曲',
  429: '操作过于频繁，请稍后重试',
  502: '音乐服务暂时不可用，请稍后重试',
};

export class BlindBoxError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function toBlindBoxSong(
  track: BlindBoxSong & Partial<Pick<BlindBoxTrack, 'album' | 'duration' | 'durationMs'>>,
): Track {
  const song = toPersonalSong({
    trackKey: track.key,
    source: track.source,
    sourceId: track.sourceId,
    title: track.title,
    artists: track.artist ? [{ name: track.artist }] : [],
    album: { name: track.album ?? null },
    coverUrl: track.coverUrl,
    durationMs: track.durationMs ?? 0,
    playable: true,
  });
  return {
    ...song,
    kind: 'song',
    duration: track.duration || song.duration,
    description: `${track.styleLabel}盲盒曲目`,
  };
}

export function createBlindBoxClient(fetcher: Fetcher = globalThis.fetch.bind(globalThis)) {
  async function request<T>(url: string, method = 'GET', body?: object): Promise<T> {
    const headers: Record<string, string> = {};
    if (method !== 'GET') {
      const { csrfToken } = await request<{ csrfToken: string }>('/api/security/csrf-token');
      if (!csrfToken) throw new BlindBoxError('无法建立安全会话，请重新登录', 403);
      headers['X-CSRF-Token'] = csrfToken;
    }
    if (body) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetcher(url, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new BlindBoxError('无法连接服务器，请稍后重试', 0);
    }
    if (!response.ok) {
      throw new BlindBoxError(ERRORS[response.status] || '操作失败，请稍后重试', response.status);
    }
    try {
      return (await response.json()) as T;
    } catch {
      throw new BlindBoxError('服务器响应异常，请稍后重试', 0);
    }
  }

  function check<T>(value: T, valid: boolean): T {
    if (!valid) throw new BlindBoxError('服务器响应异常，请稍后重试', 0);
    return value;
  }

  async function requestBox(url: string, method = 'GET', body?: object) {
    const data = await request<{ box: BlindBox }>(url, method, body);
    return check(data?.box, Array.isArray(data?.box?.tracks));
  }

  return {
    styles: async () => {
      const data = await request<{ styles: BlindBoxStyle[]; total: number }>(`${BASE_PATH}/styles`);
      return check(data, Array.isArray(data?.styles) && Number.isSafeInteger(data?.total));
    },
    draw: (style: string, count: number) =>
      requestBox(`${BASE_PATH}/draw`, 'POST', { style, count }),
    box: (id: number) => requestBox(`${BASE_PATH}/boxes/${id}`),
    favorite: (id: number) => requestBox(`${BASE_PATH}/boxes/${id}/favorite`, 'POST'),
    unfavorite: (id: number) => requestBox(`${BASE_PATH}/boxes/${id}/favorite`, 'DELETE'),
    favorites: async (limit = 12, offset = 0) => {
      const data = await request<{ boxes: BlindBoxSummary[]; total: number }>(
        `${BASE_PATH}/boxes?limit=${limit}&offset=${offset}`,
      );
      return check(data, Array.isArray(data?.boxes) && Number.isSafeInteger(data?.total));
    },
    ranking: async (metric: RankingMetric, style = 'all', limit = 8) => {
      const data = await request<{
        entries: RankingEntry[];
        styleLabel: string;
        metric: RankingMetric;
      }>(`${BASE_PATH}/ranking?${new URLSearchParams({ metric, style, limit: String(limit) })}`);
      return check(data, Array.isArray(data?.entries));
    },
  };
}

export type BlindBoxClient = ReturnType<typeof createBlindBoxClient>;
