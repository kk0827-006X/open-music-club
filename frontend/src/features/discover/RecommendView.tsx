import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  createDiscoverClient,
  uniqueDiscoverSongs,
  type DiscoverClient,
  type DiscoverFeed,
} from '../../services/music/discover.ts';
import { safeCoverUrl, type MusicActions, type MusicItem } from '../../shared/music.ts';
import { replaceBrokenCover } from '../../shared/react/image.ts';
import { IconButton } from '../../shared/react/ui.tsx';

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

function TrackSection({
  title,
  marker,
  tracks,
  empty,
  actions,
  children,
}: {
  title: string;
  marker: 'latest' | 'for-you';
  tracks: MusicItem[];
  empty: string;
  actions: TrackActions;
  children?: ReactNode;
}) {
  return (
    <section className="discover-feed-section" data-discover-section={marker} aria-label={title}>
      <header className="discover-feed-heading">
        <h3>{title}</h3>
        {children}
      </header>
      {tracks.length > 0 ? (
        <TrackList tracks={tracks} {...actions} />
      ) : (
        <p className="discover-feed-empty">{empty}</p>
      )}
    </section>
  );
}

export interface RecommendViewProps extends Partial<MusicActions> {
  active?: boolean;
  client?: DiscoverClient;
  playAll?: (tracks: readonly MusicItem[]) => Promise<void>;
}

export function RecommendView({
  active = true,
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
    setFeed(null);
    setBatch(0);
    setStatus('');

    async function load() {
      try {
        const next = await client.load(request.signal);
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
  const playlist = uniqueDiscoverSongs([
    ...latest,
    ...visibleSuggestions,
    ...genres.flatMap((genre) => genre.tracks),
  ]);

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
    <div className="discover-recommend" data-discover-recommend hidden={!active} inert={!active}>
      <div className="discover-feed-toolbar">
        {playAll && (
          <IconButton
            icon="play"
            className="discover-feed-primary"
            data-discover-play-all
            disabled={!playlist.length}
            onClick={() => void runPlayback(() => playAll(playlist), '推荐曲目暂时无法播放。')}
          >
            全部播放
          </IconButton>
        )}
        {loadFailed && (
          <button
            type="button"
            data-discover-retry
            onClick={() => setAttempt((value) => value + 1)}
          >
            重试
          </button>
        )}
        <p className="discover-feed-status" data-discover-status role="status">
          {loading ? '正在加载推荐…' : loadFailed ? '推荐暂时无法加载。' : status}
        </p>
      </div>
      {feed && (
        <div className="discover-feed-sections">
          <TrackSection
            title="最近上传"
            marker="latest"
            tracks={latest}
            empty="站内暂时没有上传歌曲。"
            actions={actions}
          />
          <TrackSection
            title="猜你喜欢"
            marker="for-you"
            tracks={visibleSuggestions}
            empty="听几首歌后再来看看。"
            actions={actions}
          >
            {suggestions.length > 0 && (
              <button type="button" data-discover-guess-refresh onClick={changeBatch}>
                换一批
              </button>
            )}
          </TrackSection>
          <section className="discover-feed-section discover-feed-genres" aria-label="曲风推荐">
            <header className="discover-feed-heading">
              <h3>曲风推荐</h3>
            </header>
            {genres.length ? (
              <div className="discover-feed-genre-grid">
                {genres.map(({ key, label, tracks }) => (
                  <section key={key} data-discover-genre={key} aria-label={label}>
                    <h4>{label}</h4>
                    {tracks.length > 0 ? (
                      <TrackList tracks={tracks} {...actions} />
                    ) : (
                      <p className="discover-feed-empty">这个曲风暂时没有推荐歌曲。</p>
                    )}
                  </section>
                ))}
              </div>
            ) : (
              <p className="discover-feed-empty">暂时没有曲风推荐。</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export default RecommendView;
