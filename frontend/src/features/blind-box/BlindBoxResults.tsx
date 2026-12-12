import { useEffect, useRef, type Ref } from 'react';
import { useReducedMotion } from '../../shared/react/hooks.ts';
import type { BlindBox, BlindBoxTrack } from '../../services/music/blind-box.ts';
import { safeCoverUrl } from '../../shared/music.ts';
import { replaceBrokenCover } from '../../shared/react/image.ts';
import { IconButton } from '../../shared/react/ui.tsx';
import { formatStamp, twoDigits } from './display.ts';

interface ResultsProps {
  ref?: Ref<HTMLElement>;
  box: BlindBox | null;
  revealed: number;
  busy: boolean;
  saving: boolean;
  status: string;
  onDraw: () => void;
  onFavorite: () => void;
  onPlay?: (track: BlindBoxTrack) => void;
  onEnqueue?: (track: BlindBoxTrack) => void;
  onEnqueueAll?: () => void;
}

export function BlindBoxResults({
  ref,
  box,
  revealed,
  busy,
  saving,
  status,
  onDraw,
  onFavorite,
  onPlay,
  onEnqueue,
  onEnqueueAll,
}: ResultsProps) {
  const rows = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced || !revealed) return;
    const entry = rows.current?.lastElementChild;
    const slide = entry?.animate?.(
      [
        { opacity: 0, transform: 'translateY(-10px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 330, easing: 'ease-out' },
    );
    return () => slide?.cancel();
  }, [revealed, reduced, box?.id]);
  const playable = box?.tracks.some((track) => track.available !== false);
  return (
    <>
      <section
        ref={ref}
        tabIndex={-1}
        className="blind-box-results"
        data-blind-box-result
        hidden={!box}
        aria-label="本箱曲目"
      >
        {box && (
          <>
            <div className="blind-box-result-head">
              <strong>本箱 {box.tracks.length} 首</strong>
              <span>
                {box.styleLabel} · {formatStamp(box.createdAt)}
              </span>
            </div>
            <div className="blind-box-cards" ref={rows}>
              {box.tracks.slice(0, revealed).map((track, index) => (
                <article key={track.key} className="blind-box-card" data-blind-box-card={track.key}>
                  <b className="blind-box-track-index">{twoDigits(index + 1)}</b>
                  <div className="blind-box-card-cover">
                    <img
                      src={safeCoverUrl(track.coverUrl)}
                      alt=""
                      loading="lazy"
                      onError={replaceBrokenCover}
                    />
                  </div>
                  <p className="blind-box-card-style">
                    <i data-style={track.style}>{track.styleLabel}</i>
                    <time>{track.duration}</time>
                  </p>
                  <div className="blind-box-track-copy">
                    <h3 title={track.title}>{track.title}</h3>
                    <p className="blind-box-card-artist">
                      {track.artist}
                      {track.album && <span> · {track.album}</span>}
                    </p>
                    {track.available === false && <small>歌曲已下架</small>}
                  </div>
                  <div className="blind-box-card-actions">
                    <IconButton
                      icon="play"
                      disabled={!onPlay || track.available === false}
                      data-blind-box-play={track.key}
                      aria-label={`播放 ${track.title}`}
                      title="播放"
                      onClick={() => onPlay?.(track)}
                    />
                    <IconButton
                      icon="plus"
                      disabled={!onEnqueue || track.available === false}
                      data-blind-box-enqueue={track.key}
                      aria-label={`将 ${track.title} 加入队列`}
                      title="加入队列"
                      onClick={() => onEnqueue?.(track)}
                    />
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </section>
      <div className="blind-box-actions" data-blind-box-actions>
        {box && (
          <>
            <button type="button" data-blind-box-again disabled={busy} onClick={onDraw}>
              再抽一箱
            </button>
            <IconButton
              icon="plus"
              data-blind-box-queue-all
              disabled={busy || !playable || !onEnqueueAll}
              onClick={onEnqueueAll}
            >
              <span>全部入队</span>
            </IconButton>
            <IconButton
              icon="heart"
              filled={box.favorited}
              data-blind-box-save
              aria-pressed={box.favorited}
              disabled={busy || saving}
              onClick={onFavorite}
            >
              <span>{box.favorited ? '已收藏' : '收藏这个盲盒'}</span>
            </IconButton>
          </>
        )}
        <p data-blind-box-status role="status">
          {status}
        </p>
      </div>
    </>
  );
}
