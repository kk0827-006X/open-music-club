// 邮局模块的兼容层：这个模块是原生 TS 页面，依赖的一些共享工具在 React 重构时改了名字或位置。
// 这里集中适配，避免散落到每个文件里，也方便上游以后调整时只改一处。
import type { SearchItem, SearchKind, SearchSource } from '../shared/music.ts';
import { toNeteaseSearchItems } from '../services/music/search.ts';
import { glyphs, paths } from '../shared/ui/icons.ts';

// 原生 DOM 拼接模板没有自动转义，统一在这里做。
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    if (character === '&') return '&amp;';
    if (character === '<') return '&lt;';
    if (character === '>') return '&gt;';
    if (character === '"') return '&quot;';
    return '&#39;';
  });
}

function glyph(name: keyof typeof glyphs) {
  return `<span class="ui-icon" data-ui-icon="${name}" aria-hidden="true">${glyphs[name]}</span>`;
}

function icon(name: keyof typeof paths, filled = false) {
  return `<svg class="ui-icon" data-ui-icon="${name}" aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="18" height="18" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
}

export const uiIcons = {
  left: glyph('left'),
  mail: icon('comment'),
  play: icon('playerPlay', true),
  playlistAdd: icon('playlistAdd'),
  plus: glyph('plus'),
  search: icon('search'),
} as const;

// 选歌器需要在本地缓存里按关键字过滤；上游把这段逻辑放进了 React 组件里。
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

// 网易云搜索：上游只保留了结果转换函数，这里补一个最小的请求封装。
export async function fetchNeteaseSearchItems(
  keyword: string,
  kind: SearchKind,
  fetcher: typeof fetch = window.fetch.bind(window),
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
