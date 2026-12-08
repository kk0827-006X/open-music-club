import { useEffect, useMemo, useRef, useState } from 'react';
import { IconButton } from '../../shared/react/ui.tsx';
import {
  fetchLocalSearchItems,
  type SearchItem,
  type SearchSource,
} from '../../services/music/search.ts';
import { fetchNeteaseSearchItems, filterSearchItems } from './helpers.ts';

export interface SelectedTrack {
  key: string;
  title: string;
  artist: string;
  source: SearchSource;
  sourceId: string;
}

export function parseInitialTrack(
  trackKey?: string | null,
  trackTitle?: string | null,
  trackArtist?: string | null,
): SelectedTrack | null {
  if (!trackKey) return null;
  const match = /^(local|netease):([1-9]\d*)$/.exec(trackKey);
  if (!match) return null;
  return {
    key: trackKey,
    title: trackTitle || '未知歌曲',
    artist: trackArtist || '未知艺术家',
    source: match[1] as SearchSource,
    sourceId: match[2],
  };
}

function selectableTracks(items: SearchItem[]): SearchItem[] {
  return items
    .filter((item) => item.kind === 'song')
    .map((item) => ({ ...item, key: `${item.source}:${item.sourceId}` }));
}

export function TrackPicker({
  selected,
  disabled,
  onSelect,
}: {
  selected: SelectedTrack | null;
  disabled: boolean;
  onSelect: (track: SelectedTrack | null) => void;
}) {
  const [source, setSource] = useState<SearchSource>('local');
  const [query, setQuery] = useState('');
  const [localItems, setLocalItems] = useState<SearchItem[]>([]);
  const [neteaseItems, setNeteaseItems] = useState<SearchItem[]>([]);
  const [localLoading, setLocalLoading] = useState(true);
  const [neteaseLoading, setNeteaseLoading] = useState(false);
  const [localError, setLocalError] = useState('');
  const [neteaseError, setNeteaseError] = useState('');
  const serialRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    setLocalLoading(true);
    setLocalError('');
    void fetchLocalSearchItems(undefined, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return;
        setLocalItems(selectableTracks(items));
        setLocalLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLocalLoading(false);
        setLocalError('本地音乐暂时无法加载');
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const term = query.trim();
    if (source !== 'netease' || !term) {
      setNeteaseItems([]);
      setNeteaseError('');
      setNeteaseLoading(false);
      return;
    }
    const serial = ++serialRef.current;
    const controller = new AbortController();
    setNeteaseLoading(true);
    setNeteaseError('');
    const timer = window.setTimeout(() => {
      void fetchNeteaseSearchItems(term, 'song', undefined, controller.signal)
        .then((items) => {
          if (controller.signal.aborted || serial !== serialRef.current) return;
          setNeteaseItems(selectableTracks(items));
          setNeteaseLoading(false);
        })
        .catch(() => {
          if (controller.signal.aborted || serial !== serialRef.current) return;
          setNeteaseItems([]);
          setNeteaseLoading(false);
          setNeteaseError('网易云搜索暂时不可用');
        });
    }, 320);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [source, query]);

  const matches = useMemo(
    () =>
      filterSearchItems(
        source === 'local' ? localItems : neteaseItems,
        query,
        source,
        'song',
      ).slice(0, 24),
    [localItems, neteaseItems, query, source],
  );

  const loading = source === 'local' ? localLoading : neteaseLoading;
  const error = source === 'local' ? localError : neteaseError;
  const statusText =
    error ||
    (loading
      ? '正在检索歌曲…'
      : matches.length
        ? `共 ${matches.length} 首歌曲，点击选择`
        : source === 'netease' && !query.trim()
          ? '输入关键词搜索网易云音乐'
          : '没有匹配的歌曲');

  return (
    <div className="post-track-picker">
      {selected ? (
        <div className="post-track-selected" data-compose-selected>
          <span className="post-source-tag" data-source={selected.source}>
            {selected.source === 'local' ? 'LOCAL' : 'NETEASE'}
          </span>
          <span className="post-track-selected-copy">
            <strong>{selected.title}</strong>
            <small>{selected.artist}</small>
          </span>
          <IconButton
            icon="close"
            className="post-icon-button"
            data-compose-clear-track
            disabled={disabled}
            aria-label="取消已选歌曲"
            onClick={() => onSelect(null)}
          />
        </div>
      ) : (
        <>
          <div className="post-track-search">
            <div className="post-segmented" role="group" aria-label="歌曲来源">
              <button
                type="button"
                data-compose-source="local"
                aria-pressed={source === 'local'}
                disabled={disabled}
                onClick={() => setSource('local')}
              >
                本地音乐
              </button>
              <button
                type="button"
                data-compose-source="netease"
                aria-pressed={source === 'netease'}
                disabled={disabled}
                onClick={() => setSource('netease')}
              >
                网易云
              </button>
            </div>
            <label className="sr-only" htmlFor="post-track-query">
              搜索歌曲
            </label>
            <input
              id="post-track-query"
              type="search"
              data-compose-query
              maxLength={80}
              autoComplete="off"
              placeholder={source === 'local' ? '筛选本地歌曲…' : '输入歌名、歌手搜索网易云…'}
              value={query}
              disabled={disabled}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {matches.length > 0 && (
            <ul className="post-track-results" data-compose-results>
              {matches.map((item, index) => (
                <li key={item.key}>
                  <button
                    type="button"
                    className="post-track-result"
                    data-compose-track={item.key}
                    disabled={disabled}
                    onClick={() =>
                      onSelect({
                        key: item.key,
                        title: item.title,
                        artist: item.artist,
                        source: item.source,
                        sourceId: item.sourceId,
                      })
                    }
                  >
                    <span className="post-track-index">{String(index + 1).padStart(2, '0')}</span>
                    <span className="post-track-result-copy">
                      <strong>{item.title}</strong>
                      <small>
                        {item.artist}
                        {item.album ? ` · ${item.album}` : ''}
                      </small>
                    </span>
                    <b className="post-source-tag" data-source={item.source}>
                      {item.source === 'local' ? 'LOCAL' : 'NETEASE'}
                    </b>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p
            className="post-field-hint"
            data-compose-track-status
            data-error={Boolean(error)}
            role="status"
          >
            {statusText}
          </p>
        </>
      )}
    </div>
  );
}
