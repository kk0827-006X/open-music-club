// 乐笺邮局前端客户端：只做协议与错误映射，不操作 DOM。
// 所有写操作沿用全站约定：先取 CSRF 令牌，再以同源 Cookie 提交。
import { FALLBACK_COVER, safeCoverUrl, type SearchItem } from '../shared/music.ts';

export type PostLetterStatus = 'draft' | 'scheduled' | 'delivered' | 'read' | 'hidden';
export type LetterDirection = 'in' | 'out' | 'public';

export type PostTrack = {
  key: string;
  source: 'local' | 'netease';
  sourceId: string;
  title: string;
  artist: string;
  coverUrl: string | null;
  playable: boolean;
  reason: string | null;
  playback:
    | { kind: 'local-stream'; url: string }
    | { kind: 'netease-resolve'; id: string; level: string }
    | null;
};

export type PostStamp = { id: string; name: string; english: string; glyph: string };
export type PostStationery = { id: string; name: string; className: string };
export type PostPostmark = { id: string; name: string; english: string; glyph: string };

export type LetterPermissions = {
  edit: boolean;
  withdraw: boolean;
  reschedule: boolean;
  delete: boolean;
  restore: boolean;
  read: boolean;
  reply: boolean;
  publishSender: boolean;
  publishRecipient: boolean;
};

export type PostLetter = {
  id: number;
  direction: LetterDirection;
  status: PostLetterStatus;
  note: string;
  track: PostTrack | null;
  stationery: PostStationery | null;
  stamp: PostStamp | null;
  sender: { id: number | null; nickname: string; anonymous: boolean };
  recipient: { id: number | null; nickname: string };
  deliverAt: number | null;
  createdAt: number;
  readAt: number | null;
  deletedAt: number | null;
  parentId: number | null;
  rootId: number;
  threadLength: number;
  postmarks: PostPostmark[];
  published: { senderOk: boolean; recipientOk: boolean; onWall: boolean };
  permissions: LetterPermissions;
  removedByAdmin: boolean;
  attachments: PostAttachment[];
};

export type PostOverview = {
  userId: number;
  unread: number;
  outbox: Record<string, number>;
  quota: {
    limits: { dailySendLimit: number; dailyRecipientLimit: number; inFlightLimit: number };
    sentToday: number;
    inFlight: number;
    remainingToday: number;
  };
  notifyInApp: boolean;
  collection: {
    stamps: number;
    stationery: number;
    totalStamps: number;
    totalStationery: number;
  };
};

export type PostMember = { id: number; nickname: string; blocked: boolean };

// 好友关系：none=未申请，pending_out=我已申请，pending_in=对方申请了我，friend=已是好友
export type PenPal = {
  userId: number | null;
  nickname: string;
  sent: number;
  received: number;
  anonymousSent: number;
  anonymousReceived: number;
  firstAt: number | null;
  lastAt: number | null;
  hiddenIdentity: boolean;
};

export type CollectionStamp = PostStamp & {
  rule: { type: string; n?: number };
  acquired: boolean;
  acquiredAt: number | null;
  letterId: number | null;
};

export type CollectionStationery = PostStationery & {
  english: string;
  rule: { type: string; n?: number };
  unlocked: boolean;
  acquiredAt: number | null;
};

export type PostCollection = {
  stamps: CollectionStamp[];
  stationery: CollectionStationery[];
  postmarks: PostPostmark[];
  stats: {
    sent: number;
    received: number;
    replies: number;
    distinctPenPals: number;
    maxThreadLength: number;
  };
};

export type PostAttachment = {
  id: number;
  kind: 'image' | 'file';
  name: string;
  mime: string;
  size: number;
  url: string;
};

export type PostSettings = {
  notifyInApp: boolean;
  // 只用于笔友航线里程统计；空表示未设置。
  cityId: string | null;
};

export type PostCity = { id: string; name: string; country: string; lat: number; lon: number };

export type PenPalRouteLetter = {
  id: number;
  direction: 'out' | 'in';
  note: string;
  trackTitle: string | null;
  trackArtist: string | null;
  deliverAt: number;
  distanceKm: number;
};

// 笔友航线：城市、里程统计与最近往来，供 route-map.ts 画连接图。
export type PenPalRoute = {
  penPal: { id: number; nickname: string };
  me: { city: PostCity | null };
  penPalCity: PostCity | null;
  missingCity: { me: boolean; penPal: boolean };
  stats: {
    letters: number;
    distanceKm: number;
    cities: number;
    countries: number;
    firstAt: number | null;
    lastAt: number | null;
  };
  letters: PenPalRouteLetter[];
};
export type PostBlock = { id: number; nickname: string; createdAt: number };

export type LetterInput = {
  attachmentIds?: number[];
  recipientId?: number;
  parentId?: number;
  trackKey?: string | null;
  trackTitle?: string | null;
  trackArtist?: string | null;
  note?: string;
  stationeryId?: string | null;
  stampId?: string | null;
  anonymous?: boolean;
  deliverAt?: number | null;
  action?: 'draft' | 'send';
  send?: boolean;
  withdraw?: boolean;
  pubSenderOk?: boolean;
  pubRecipientOk?: boolean;
};

type Fetcher = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

export class PostOfficeClientError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'PostOfficeClientError';
    this.status = status;
  }
}

const STATUS_MESSAGES: Record<number, string> = {
  400: '提交内容无效，请检查后重试',
  401: '登录已失效，请重新登录',
  403: '权限不足或对方已拒收',
  404: '这封信或这个成员已不存在',
  409: '信件状态已变化，请刷新后重试',
  413: '提交内容过大',
  429: '操作过于频繁或已达寄信限额，请稍后重试',
  502: '网易云服务暂时不可用',
};

export function postOfficeErrorMessage(error: unknown, fallback: string): string {
  return error instanceof PostOfficeClientError ? error.message : fallback;
}

function queryString(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function createPostOfficeClient(fetcher: Fetcher = globalThis.fetch.bind(globalThis)) {
  async function send(url: string, options?: RequestInit) {
    try {
      return await fetcher(url, { credentials: 'same-origin', cache: 'no-store', ...options });
    } catch {
      throw new PostOfficeClientError('无法连接服务器，请稍后重试');
    }
  }

  async function csrfHeaders(): Promise<Record<string, string>> {
    const response = await send('/api/security/csrf-token');
    const body: unknown = await response.json().catch(() => null);
    const token = body && typeof body === 'object' && 'csrfToken' in body ? body.csrfToken : null;
    if (!response.ok || typeof token !== 'string' || !token)
      throw new PostOfficeClientError('无法建立安全会话，请重新登录', 403);
    return { 'X-CSRF-Token': token };
  }

  async function readResponse<T>(response: Awaited<ReturnType<Fetcher>>): Promise<T> {
    if (!response.ok) {
      throw new PostOfficeClientError(
        STATUS_MESSAGES[response.status] || '邮局暂时无法响应，请稍后重试',
        response.status,
      );
    }
    try {
      return (await response.json()) as T;
    } catch {
      throw new PostOfficeClientError('服务器响应异常，请稍后重试', response.status);
    }
  }

  async function request<T>(url: string, method = 'GET', body?: object): Promise<T> {
    const headers: Record<string, string> = method === 'GET' ? {} : await csrfHeaders();
    if (body) headers['Content-Type'] = 'application/json';
    return readResponse(
      await send(url, {
        method,
        headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    );
  }

  const pageQuery = (params: {
    cursor?: string;
    limit?: number;
    unread?: boolean;
    penPalId?: number;
    source?: string;
  }) =>
    queryString({
      cursor: params.cursor,
      limit: params.limit,
      unread: params.unread ? '1' : undefined,
      penPalId: params.penPalId,
      source: params.source,
    });

  return {
    overview: () => request<PostOverview>('/api/post/overview'),
    uploadAttachments: async (files: File[]) => {
      const headers = await csrfHeaders();
      const body = new FormData();
      for (const file of files) body.append('files', file);
      const response = await send('/api/post/attachments', { method: 'POST', headers, body });
      return (await readResponse<{ attachments: PostAttachment[] }>(response)).attachments;
    },
    removeAttachment: (id: number) =>
      request<{ deleted: boolean }>(`/api/post/attachments/${id}`, 'DELETE'),
    members: async () => (await request<{ members: PostMember[] }>('/api/post/members')).members,
    inbox: (
      params: {
        cursor?: string;
        limit?: number;
        unread?: boolean;
        penPalId?: number;
        source?: string;
      } = {},
    ) =>
      request<{ letters: PostLetter[]; nextCursor: string | null; unread: number }>(
        `/api/post/inbox${pageQuery(params)}`,
      ),
    outbox: (params: { cursor?: string; status?: string } = {}) =>
      request<{ letters: PostLetter[]; nextCursor: string | null; counts: Record<string, number> }>(
        `/api/post/outbox${queryString({ cursor: params.cursor, status: params.status })}`,
      ),
    letter: async (id: number) =>
      (await request<{ letter: PostLetter }>(`/api/post/letters/${id}`)).letter,
    thread: (rootId: number) =>
      request<{ rootId: number; letters: PostLetter[]; length: number }>(
        `/api/post/threads/${rootId}`,
      ),
    createLetter: async (input: LetterInput) =>
      (await request<{ letter: PostLetter }>('/api/post/letters', 'POST', input)).letter,
    updateLetter: async (id: number, input: LetterInput) =>
      (await request<{ letter: PostLetter }>(`/api/post/letters/${id}`, 'PATCH', input)).letter,
    deleteLetter: (id: number) =>
      request<{ deleted: boolean; mode?: string }>(`/api/post/letters/${id}`, 'DELETE'),
    markRead: (id: number) =>
      request<{ letter: PostLetter; stampsGained: string[] }>(
        `/api/post/letters/${id}/read`,
        'POST',
        {},
      ),
    collection: () => request<PostCollection>('/api/post/collection'),
    wall: (cursor?: string) =>
      request<{ letters: PostLetter[]; nextCursor: string | null }>(
        `/api/post/wall${queryString({ cursor })}`,
      ),
    penPals: async () => (await request<{ penPals: PenPal[] }>('/api/post/pen-pals')).penPals,
    cities: async () => (await request<{ cities: PostCity[] }>('/api/post/cities')).cities,
    penPalRoute: (userId: number) => request<PenPalRoute>(`/api/post/pen-pals/${userId}/route`),
    search: (q: string, cursor?: string) =>
      request<{ letters: PostLetter[]; nextCursor: string | null }>(
        `/api/post/search${queryString({ q, cursor })}`,
      ),
    trash: () => request<{ letters: PostLetter[]; retentionDays: number }>('/api/post/trash'),
    restoreTrash: (id: number) =>
      request<{ restored: boolean }>(`/api/post/trash/${id}/restore`, 'POST', {}),
    purgeTrash: (id: number) => request<{ deleted: boolean }>(`/api/post/trash/${id}`, 'DELETE'),
    settings: async () =>
      (await request<{ settings: PostSettings }>('/api/post/settings')).settings,
    saveSettings: async (settings: Partial<PostSettings>) =>
      (await request<{ settings: PostSettings }>('/api/post/settings', 'PUT', settings)).settings,
    blocks: async () => (await request<{ blocks: PostBlock[] }>('/api/post/blocks')).blocks,
    block: (userId: number) =>
      request<{ blocked: boolean; userId: number }>(`/api/post/blocks/${userId}`, 'PUT', {}),
    unblock: (userId: number) =>
      request<{ blocked: boolean; userId: number }>(`/api/post/blocks/${userId}`, 'DELETE'),
  };
}

export type PostOfficeClient = ReturnType<typeof createPostOfficeClient>;

// 把信里的标准曲目对象转回全站播放器认识的 SearchItem；不创建第二套播放逻辑。
export function letterToSong(letter: PostLetter): SearchItem | null {
  const track = letter.track;
  if (!track) return null;
  return {
    key: track.key,
    kind: 'song',
    source: track.source,
    sourceId: track.sourceId,
    title: track.title,
    artist: track.artist || '未知艺术家',
    album: '未归档',
    coverUrl: track.coverUrl ? safeCoverUrl(track.coverUrl) : FALLBACK_COVER,
    duration: '—',
    year: '—',
    description: '',
  };
}

export function formatDateTime(value: number | null): string {
  if (!value) return '—';
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDate(value: number | null): string {
  if (!value) return '—';
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
}

export function deliveryCountdown(deliverAt: number | null, now = Date.now()): string {
  if (!deliverAt) return '—';
  const remaining = deliverAt - now;
  if (remaining <= 0) return '已送达';
  const minutes = Math.ceil(remaining / 60000);
  if (minutes < 60) return `还有 ${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `还有 ${hours} 小时 ${minutes % 60} 分钟`;
  return `还有 ${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
}

export function statusText(status: PostLetterStatus): string {
  return (
    {
      draft: '草稿',
      scheduled: '在途',
      delivered: '已送达',
      read: '已读',
      hidden: '已移除',
    } as const
  )[status];
}

export function toDateTimeLocal(value: number): string {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function scheduleBounds(now = Date.now()) {
  return {
    min: toDateTimeLocal(now + 60_000),
    max: toDateTimeLocal(now + 365 * 24 * 60 * 60 * 1000),
  };
}

export const NOTE_MAX_LENGTH = 300;

// 表单校验与后端保持一致：前端只做即时提示，服务端仍是权威。
export function validateCompose(
  input: {
    recipientId: number | null;
    parentId?: number;
    trackKey: string | null;
    note: string;
    mode: 'send' | 'draft';
    scheduled: boolean;
    deliverAt: number | null;
    isSelf: boolean;
  },
  now = Date.now(),
): string | null {
  if (!input.recipientId && !input.parentId) return '请选择收信人';
  if (input.mode === 'send' && !input.trackKey) return '请选择一首要寄出的歌曲';
  const length = [...input.note].length;
  if (length > NOTE_MAX_LENGTH) return `短笺最多 ${NOTE_MAX_LENGTH} 个字符`;
  if (input.mode === 'draft') return null;
  if (input.isSelf && !input.scheduled) return '写给自己的时光信必须选择未来送达时间';
  if (input.scheduled) {
    if (!input.deliverAt || !Number.isFinite(input.deliverAt)) return '请选择送达时间';
    if (input.deliverAt < now + 60_000) return '定时投递至少需要 60 秒后送达';
    if (input.deliverAt > now + 365 * 24 * 60 * 60 * 1000) return '定时投递最多安排在一年内';
  }
  return null;
}
