import type { TrackReference } from '../../shared/music.ts';

export type DanmakuKind = 'text' | 'image' | 'voice';
export type DanmakuMessage = {
  id: number;
  content: string;
  kind: DanmakuKind;
  nickname: string;
  mine: boolean;
  positionMs: number;
  mediaUrl: string | null;
  mediaDurationMs: number;
};
export type DanmakuDraft = TrackReference & {
  positionMs: number;
  content: string;
} & ({ kind: 'text' } | { kind: 'image' | 'voice'; file: File });

export interface DanmakuClient {
  list(track: TrackReference, positionMs: number, signal?: AbortSignal): Promise<DanmakuMessage[]>;
  send(draft: DanmakuDraft, signal?: AbortSignal): Promise<DanmakuMessage>;
  remove(id: number, signal?: AbortSignal): Promise<void>;
}

export class DanmakuClientError extends Error {}

const PATH = '/api/me/danmaku';
const errors: Partial<Record<number, string>> = {
  400: '内容校验未通过，请检查文字或媒体文件。',
  401: '登录已失效，请重新登录。',
  403: '安全校验失败或没有操作权限。',
  404: '弹幕或这首歌曲已不存在。',
  413: '媒体文件超过服务器允许的大小。',
  429: '操作过于频繁，请稍后重试。',
};
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonnegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function safeDanmakuMediaUrl(url: unknown, id: number): string | null {
  return Number.isSafeInteger(id) && id > 0 && url === `${PATH}/${id}/media` ? url : null;
}

function responseMessage(item: unknown): DanmakuMessage | null {
  if (!isObject(item)) return null;
  const { id, content, kind, nickname, mine, positionMs, mediaDurationMs, mediaUrl } = item;
  if (
    !isNonnegativeInteger(id) ||
    id === 0 ||
    !isNonnegativeInteger(positionMs) ||
    !isNonnegativeInteger(mediaDurationMs) ||
    (kind !== 'text' && kind !== 'image' && kind !== 'voice') ||
    typeof content !== 'string' ||
    typeof nickname !== 'string' ||
    typeof mine !== 'boolean'
  ) {
    return null;
  }
  return {
    id,
    content,
    kind,
    nickname,
    mine,
    positionMs,
    mediaUrl: kind === 'text' ? null : safeDanmakuMediaUrl(mediaUrl, id),
    mediaDurationMs,
  };
}

type Fetcher = (
  url: string,
  options?: RequestInit,
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

export function createDanmakuClient(
  fetcher: Fetcher = globalThis.fetch.bind(globalThis),
): DanmakuClient {
  async function request(url: string, options: RequestInit = {}) {
    let response;
    try {
      response = await fetcher(url, { credentials: 'same-origin', cache: 'no-store', ...options });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new DanmakuClientError('网络暂时不可用，请检查连接后重试。');
    }
    if (!response.ok)
      throw new DanmakuClientError(errors[response.status] ?? '弹幕服务暂时不可用。');
    return response;
  }

  async function json(response: Awaited<ReturnType<typeof request>>) {
    try {
      const body: unknown = await response.json();
      if (isObject(body)) return body;
    } catch {
      // 统一处理不完整或无效的 JSON。
    }
    throw new DanmakuClientError('弹幕服务响应异常，请稍后重试。');
  }

  async function mutationHeaders(signal?: AbortSignal) {
    const body = await json(await request('/api/security/csrf-token', { signal }));
    if (typeof body.csrfToken !== 'string' || body.csrfToken.length === 0) {
      throw new DanmakuClientError('安全校验失败，请刷新页面后重试。');
    }
    return { 'X-CSRF-Token': body.csrfToken };
  }

  return {
    async list({ source, sourceId }, positionMs, signal) {
      const params = new URLSearchParams({ source, sourceId, positionMs: String(positionMs) });
      const body = await json(await request(`${PATH}?${params}`, { signal }));
      if (!Array.isArray(body.messages))
        throw new DanmakuClientError('弹幕服务响应异常，请稍后重试。');
      return body.messages.map(responseMessage).filter((item) => item !== null);
    },
    async send(draft, signal) {
      const { source, sourceId, positionMs, content, kind } = draft;
      const fields = { source, sourceId, positionMs, content, kind };
      const headers = await mutationHeaders(signal);
      let body: BodyInit;
      if (kind === 'text') {
        body = JSON.stringify(fields);
      } else {
        const form = new FormData();
        for (const [name, value] of Object.entries(fields)) form.set(name, String(value));
        form.set('file', draft.file);
        body = form;
      }
      const result = await json(
        await request(PATH, {
          method: 'POST',
          headers: kind === 'text' ? { ...headers, 'Content-Type': 'application/json' } : headers,
          body,
          signal,
        }),
      );
      const message = responseMessage(result.message);
      if (!message) throw new DanmakuClientError('弹幕服务响应异常，请稍后重试。');
      return message;
    },
    async remove(id, signal) {
      if (!Number.isSafeInteger(id) || id <= 0) return;
      const headers = await mutationHeaders(signal);
      await request(`${PATH}/${id}`, { method: 'DELETE', headers, signal });
    },
  };
}
