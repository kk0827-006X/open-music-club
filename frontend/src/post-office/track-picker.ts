import {
  fetchLocalSearchItems,
  type SearchItem,
  type SearchSource,
} from '../services/music/search.ts';
import { escapeHtml, fetchNeteaseSearchItems, filterSearchItems } from './compat.ts';
import type { ComposeInitial } from './compose-markup.ts';

type SelectedTrack = {
  key: string;
  title: string;
  artist: string;
  source: SearchSource;
  sourceId: string;
};

function selectableTracks(items: SearchItem[]): SearchItem[] {
  // 歌曲检索结果带类别，寄信与播放器统一使用来源和曲目 ID。
  return items
    .filter((item) => item.kind === 'song')
    .map((item) => ({ ...item, key: `${item.source}:${item.sourceId}` }));
}

function parseInitialTrack(initial: ComposeInitial): SelectedTrack | null {
  if (!initial.trackKey) return null;
  const match = /^(local|netease):([1-9]\d*)$/.exec(initial.trackKey);
  if (!match) return null;
  return {
    key: initial.trackKey,
    title: initial.trackTitle || '未知歌曲',
    artist: initial.trackArtist || '未知艺术家',
    source: match[1] as SearchSource,
    sourceId: match[2],
  };
}

export function mountTrackPicker(
  root: HTMLElement,
  initial: ComposeInitial,
  signal: AbortSignal,
  onSelected: () => void,
) {
  const query = root.querySelector<HTMLInputElement>('[data-compose-query]')!;
  const results = root.querySelector<HTMLUListElement>('[data-compose-results]')!;
  const selectedBox = root.querySelector<HTMLElement>('[data-compose-selected]')!;
  const trackStatus = root.querySelector<HTMLElement>('[data-compose-track-status]')!;
  let source: SearchSource = 'local';
  let localItems: SearchItem[] = [];
  let neteaseItems: SearchItem[] = [];
  let selected: SelectedTrack | null = parseInitialTrack(initial);
  let localLoading = true;
  let neteaseLoading = false;
  let localError = '';
  let neteaseError = '';
  let neteaseTimer = 0;
  let requestSerial = 0;
  let neteaseController: AbortController | null = null;
  const currentItems = () => (source === 'local' ? localItems : neteaseItems);

  const renderSelected = () => {
    if (!selected) {
      selectedBox.innerHTML = '<span>还没有选歌</span>';
      return;
    }
    selectedBox.innerHTML = `<span class="post-source-tag" data-source="${selected.source}">${selected.source === 'local' ? 'LOCAL' : 'NETEASE'}</span>
      <strong>${escapeHtml(selected.title)}</strong><small>${escapeHtml(selected.artist)}</small>
      <button type="button" data-compose-clear-track aria-label="取消已选歌曲">×</button>`;
  };

  const renderResults = () => {
    const matches = filterSearchItems(currentItems(), query.value, source, 'song').slice(0, 30);
    results.innerHTML = matches
      .map(
        (item, index) => `<li>
      <button type="button" class="post-track-result${selected?.key === item.key ? ' is-selected' : ''}" data-compose-track="${escapeHtml(item.key)}">
        <span>${String(index + 1).padStart(2, '0')}</span>
        <span class="post-track-result-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.artist)} · ${escapeHtml(item.album)}</small></span>
        <b class="post-source-tag" data-source="${item.source}">${item.source === 'local' ? 'LOCAL' : 'NETEASE'}</b>
      </button>
    </li>`,
      )
      .join('');
    const loading = localLoading || neteaseLoading;
    const error = source === 'local' ? localError : neteaseError;
    trackStatus.textContent =
      error ||
      (loading
        ? '正在检索歌曲…'
        : matches.length
          ? `找到 ${matches.length} 首歌曲，点选即可随信寄出。`
          : source === 'netease' && !query.value.trim()
            ? '输入关键词搜索网易云音乐。'
            : '没有匹配的歌曲。');
    trackStatus.dataset.error = String(Boolean(error));
  };

  const render = () => {
    renderSelected();
    renderResults();
  };

  const loadLocal = () => {
    localLoading = true;
    localError = '';
    render();
    void fetchLocalSearchItems(undefined, signal)
      .then((items) => {
        if (signal.aborted) return;
        localItems = selectableTracks(items);
        localLoading = false;
        render();
      })
      .catch(() => {
        if (signal.aborted) return;
        localLoading = false;
        localError = '本地音乐暂时无法加载';
        render();
      });
  };

  const searchNetease = (immediate = false) => {
    requestSerial += 1;
    const serial = requestSerial;
    window.clearTimeout(neteaseTimer);
    neteaseController?.abort();
    neteaseItems = [];
    neteaseError = '';
    if (source !== 'netease' || !query.value.trim()) {
      neteaseLoading = false;
      render();
      return;
    }
    neteaseLoading = true;
    render();
    neteaseTimer = window.setTimeout(
      () => {
        const current = new AbortController();
        neteaseController = current;
        void fetchNeteaseSearchItems(query.value, 'song', undefined, current.signal)
          .then((items) => {
            if (signal.aborted || serial !== requestSerial || current.signal.aborted) return;
            neteaseItems = selectableTracks(items);
            neteaseLoading = false;
            render();
          })
          .catch(() => {
            if (signal.aborted || current.signal.aborted) return;
            neteaseLoading = false;
            neteaseError = '网易云搜索暂时不可用';
            render();
          });
      },
      immediate ? 0 : 320,
    );
  };

  root.addEventListener(
    'click',
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('[data-compose-clear-track]')) {
        selected = null;
        render();
        return;
      }
      const sourceButton = target.closest<HTMLButtonElement>('[data-compose-source]');
      if (sourceButton) {
        source = sourceButton.dataset.composeSource as SearchSource;
        root.querySelectorAll<HTMLButtonElement>('[data-compose-source]').forEach((button) => {
          button.setAttribute('aria-pressed', String(button === sourceButton));
        });
        searchNetease(true);
        render();
        return;
      }
      const trackButton = target.closest<HTMLButtonElement>('[data-compose-track]');
      if (trackButton) {
        const item = currentItems().find((entry) => entry.key === trackButton.dataset.composeTrack);
        if (!item) return;
        selected = {
          key: item.key,
          title: item.title,
          artist: item.artist,
          source: item.source,
          sourceId: item.sourceId,
        };
        render();
        onSelected();
      }
    },
    { signal },
  );

  query.addEventListener(
    'input',
    () => {
      if (source === 'netease') searchNetease();
      renderResults();
    },
    { signal },
  );

  signal.addEventListener(
    'abort',
    () => {
      window.clearTimeout(neteaseTimer);
      neteaseController?.abort();
    },
    { once: true },
  );

  loadLocal();
  return {
    get selected() {
      return selected;
    },
  };
}
