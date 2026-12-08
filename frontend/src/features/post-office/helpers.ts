import type { SearchItem, SearchKind, SearchSource } from '../../shared/music.ts';
import { toNeteaseSearchItems } from '../../services/music/search.ts';
import type { PostLetter } from '../../services/post-office.ts';

export function filterSearchItems(
  items: SearchItem[],
  query: string,
  source: SearchSource,
  kind: SearchKind,
): SearchItem[] {
  const term = query.trim().toLocaleLowerCase();
  return items.filter((item) => {
    if (item.source !== source || item.kind !== kind) return false;
    if (!term) return true;
    return `${item.title} ${item.artist} ${item.album ?? ''}`.toLocaleLowerCase().includes(term);
  });
}

export async function fetchNeteaseSearchItems(
  keyword: string,
  kind: SearchKind,
  fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
  signal?: AbortSignal,
): Promise<SearchItem[]> {
  const type = kind === 'song' ? '1' : kind === 'album' ? '10' : '100';
  const response = await fetcher(
    `/api/netease/search?keywords=${encodeURIComponent(keyword)}&type=${type}`,
    { credentials: 'same-origin', signal },
  );
  if (!response.ok) throw new Error('网易云搜索暂时不可用');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('code' in result) || result.code !== 200)
    throw new Error('网易云搜索暂时不可用');
  return toNeteaseSearchItems(result, kind);
}

export function formatFileSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function stationeryClass(letter: Pick<PostLetter, 'stationery'>): string {
  return letter.stationery?.className || 'stationery-plain';
}

export function peerLabel(letter: PostLetter): string {
  if (letter.direction === 'out') return `寄给 ${letter.recipient.nickname}`;
  if (letter.sender.anonymous) return `匿名来信 · ${letter.sender.nickname}`;
  return `来自 ${letter.sender.nickname}`;
}

export function previewText(letter: PostLetter): string {
  const note = letter.note.trim();
  if (!note) return letter.track ? '只寄来一首歌，没有写短笺。' : '这封信还没有写内容。';
  return note.length > 64 ? `${note.slice(0, 64)}…` : note;
}
