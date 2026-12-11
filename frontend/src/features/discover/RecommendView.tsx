import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  createDiscoverClient,
  uniqueDiscoverSongs,
  type DiscoverClient,
  type DiscoverFeed,
} from '../../services/music/discover.ts';
import {
  FALLBACK_COVER,
  safeCoverUrl,
  type MusicActions,
  type MusicItem,
} from '../../shared/music.ts';
import { replaceBrokenCover } from '../../shared/react/image.ts';
import { IconButton } from '../../shared/react/ui.tsx';
import { RecommendShelf } from './RecommendShelf';

const BATCH_SIZE = 6;
const FEED_CACHE_MS = 60_000;
type TrackActions = {
  onPlay?: (track: MusicItem) => void;
  onEnqueue?: MusicActions['enqueue'];
};

function TrackList({ tracks, onPlay, onEnqueue }: TrackActions & { tracks: MusicItem[] }) {
  return (
    <ul className="discover-track-list">
      {tracks.map((track) => (
        <li key={`${track.source}:${track.sourceId}`} data-discover-song={track.key}>
          <img
            src={safeCoverUrl(track.coverUrl)}
            alt=""
            loading="lazy"
            onError={replaceBrokenCover}
          />
          <div className="discover-track-copy">
            <strong>{track.title}</strong>
            <small>
              {track.artist} · {track.duration}
            </small>
          </div>
          <div className="track-row-actions">
            {onPlay && (
              <IconButton
                icon="play"
                className="track-row-action track-row-play"
                title="播放"
                data-discover-play={track.key}
                aria-label={`播放 ${track.title}`}
                onClick={() => onPlay(track)}
              />
            )}
            {onEnqueue && (
              <IconButton
                icon="plus"
                className="track-row-action"
                title="加入队列"
                data-discover-enqueue={track.key}
                aria-label={`加入队列 ${track.title}`}
                onClick={() => onEnqueue(track)}
              />
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

export interface RecommendViewProps extends Partial<MusicActions> {
  active?: boolean;
  visible?: boolean;
  client?: DiscoverClient;
  playAll?: (tracks: readonly MusicItem[]) => Promise<void>;
}

export function RecommendView({
  active = true,
  visible = active,
  client: injectedClient,
  play,
  enqueue,
  playAll,
}: RecommendViewProps) {
  const client = useMemo(() => injectedClient ?? createDiscoverClient(), [injectedClient]);
  const [feed, setFeed] = useState<DiscoverFeed | null>(null);
  const [loading, setLoading] = useState(active);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [batch, setBatch] = useState(0);
  const [status, setStatus] = useState('');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const panelId = useId();
  const feedClient = useRef(client);
  const loaded = useRef<{ client: DiscoverClient; attempt: number; at: number } | null>(null);

  useEffect(() => {
    if (!active) return;
    const previous = loaded.current;
    if (
      previous?.client === client &&
      previous.attempt === attempt &&
      Date.now() - previous.at < FEED_CACHE_MS
    )
      return;
    const request = new AbortController();
    setLoading(true);
    setLoadFailed(false);
    if (feedClient.current !== client) {
      feedClient.current = client;
      setFeed(null);
    }
    setBatch(0);
    setStatus('');

    async function load() {
      try {
        const next = await client.load(request.signal, (partial) => {
          if (!request.signal.aborted) setFeed(partial);
        });
        if (!request.signal.aborted) {
          loaded.current = { client, attempt, at: Date.now() };
          setFeed(next);
        }
      } catch {
        if (!request.signal.aborted) setLoadFailed(true);
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => request.abort();
  }, [active, client, attempt]);

  const latest = uniqueDiscoverSongs(feed?.latest ?? []);
  const suggestions = uniqueDiscoverSongs(feed?.forYou ?? []);
  const visibleSuggestions = suggestions.slice(batch * BATCH_SIZE, (batch + 1) * BATCH_SIZE);
  const genres = (feed?.genres ?? []).map((genre) => ({
    ...genre,
    tracks: uniqueDiscoverSongs(genre.tracks),
  }));
  const albums = [
    { key: 'latest', title: '最近上传', tracks: latest, empty: '站内暂时没有上传歌曲。' },
    {
      key: 'for-you',
      title: '猜你喜欢',
      tracks: visibleSuggestions,
      empty: '听几首歌后再来看看。',
    },
    ...genres.map(({ key, label, tracks }) => ({
      key,
      title: label,
      tracks,
      empty: '这个曲风暂时没有推荐歌曲。',
    })),
  ];
  const opened = albums.find(({ key }) => key === openKey);

  function changeBatch() {
    const batches = Math.ceil(suggestions.length / BATCH_SIZE);
    if (batches < 2) {
      setStatus('目前推荐曲目不足，听几首歌后再来看看。');
      return;
    }
    const next = (batch + 1) % batches;
    setBatch(next);
    setStatus(`已切换到第 ${next + 1} 批推荐。`);
  }

  async function runPlayback(action: () => Promise<void>, fallback: string) {
    setStatus('');
    try {
      await action();
    } catch {
      setStatus(fallback);
    }
  }

  const actions = {
    onPlay: play
      ? (track: MusicItem) => void runPlayback(() => play(track), '歌曲暂时无法播放。')
      : undefined,
    onEnqueue: enqueue,
  };

  return (
    <div className="discover-recommend" data-discover-recommend hidden={!visible} inert={!active}>
      <div className="discover-feed-status-box">
        <p className="discover-feed-status" data-discover-status role="status">
          {loadFailed
            ? '推荐暂时无法加载。'
            : status || (loading ? (feed ? '正在更新推荐…' : '正在加载推荐…') : '')}
        </p>
        {loadFailed && (
          <button
            type="button"
            data-discover-retry
            onClick={() => setAttempt((value) => value + 1)}
          >
            重试
          </button>
        )}
      </div>
      {feed && (
        <RecommendShelf
          active={active}
          visible={visible}
          albums={albums.map(({ key, title, tracks }) => ({
            key,
            title,
            group: key === 'latest' ? '站内上传' : key === 'for-you' ? '个性推荐' : '曲风推荐',
            count: tracks.length,
            cover:
              tracks
                .map(({ coverUrl }) => safeCoverUrl(coverUrl))
                .find((url) => url !== FALLBACK_COVER) ?? FALLBACK_COVER,
          }))}
          open={opened?.key ?? null}
          onOpen={(key) => setOpenKey((current) => (current === key ? null : key))}
          onClose={() => setOpenKey(null)}
          panelId={panelId}
        >
          {opened && (
            <section
              className="discover-feed-section"
              id={panelId}
              data-discover-section={opened.key}
              data-discover-genre={
                opened.key === 'latest' || opened.key === 'for-you' ? undefined : opened.key
              }
              aria-label={opened.title}
            >
              <header className="discover-feed-heading">
                <div>
                  <h3>{opened.title}</h3>
                  <p className="discover-feed-subtitle">推荐合辑 · {opened.tracks.length} 首</p>
                </div>
                <div className="discover-feed-heading-actions">
                  {opened.key === 'for-you' && suggestions.length > 0 && (
                    <button type="button" data-discover-guess-refresh onClick={changeBatch}>
                      换一批
                    </button>
                  )}
                  {playAll && opened.tracks.length > 0 && (
                    <IconButton
                      icon="play"
                      data-discover-play-album
                      onClick={() =>
                        void runPlayback(() => playAll(opened.tracks), '这张合辑暂时无法播放。')
                      }
                    >
                      播放本辑
                    </IconButton>
                  )}
                  <button type="button" aria-label="关闭合辑" onClick={() => setOpenKey(null)}>
                    ×
                  </button>
                </div>
              </header>
              {opened.tracks.length > 0 ? (
                <TrackList tracks={opened.tracks} {...actions} />
              ) : (
                <p className="discover-feed-empty">{opened.empty}</p>
              )}
            </section>
          )}
        </RecommendShelf>
      )}
    </div>
  );
}

export default RecommendView;
