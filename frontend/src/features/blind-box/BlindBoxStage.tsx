import { useEffect, useRef } from 'react';
import { mountSelector } from '../../graphics/blind-box/selector.ts';
import type { BlindBoxTrack } from '../../services/music/blind-box.ts';
import { safeCoverUrl } from '../../shared/music.ts';
import { replaceBrokenCover } from '../../shared/react/image.ts';
import { twoDigits } from './display.ts';

const COUNTS = [1, 3, 5] as const;

interface StageProps {
  active: boolean;
  reduced: boolean;
  busy: boolean;
  spinning: boolean;
  count: number;
  boxId?: number;
  focusedTrack: BlindBoxTrack | null;
  hint: string;
  onCountChange: (count: number) => void;
  onDraw: () => void;
  onViewTracks: () => void;
  onNavigateUpload?: () => void;
}

export function BlindBoxStage({
  active,
  reduced,
  busy,
  spinning,
  count,
  boxId,
  focusedTrack,
  hint,
  onCountChange,
  onDraw,
  onViewTracks,
  onNavigateUpload,
}: StageProps) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const foreground = useRef<HTMLDivElement>(null);
  const selector = useRef<ReturnType<typeof mountSelector>>(undefined);
  function press(key: HTMLButtonElement) {
    if (reduced) return;
    key.animate?.(
      [{ transform: 'none' }, { transform: 'translateY(2px) scale(.97)' }, { transform: 'none' }],
      { duration: 165, easing: 'ease-out' },
    );
  }
  useEffect(() => {
    if (!active || !host.current || !canvas.current) return;
    const machine = mountSelector(host.current, canvas.current, reduced);
    selector.current = machine;
    return () => {
      machine?.dispose();
      selector.current = undefined;
    };
  }, [active, reduced]);
  useEffect(() => {
    selector.current?.spin(spinning);
  }, [active, reduced, spinning]);
  useEffect(() => {
    if (!active || !focusedTrack || reduced) return;
    const lift = foreground.current?.animate?.(
      [
        { opacity: 0, transform: 'translateY(22%) scale(.77) rotateX(-30deg)' },
        { opacity: 1, transform: 'translateY(0) scale(1) rotateX(0deg)', offset: 0.33 },
        { opacity: 1, transform: 'translateY(-2%)', offset: 0.86 },
        { opacity: 0, transform: 'translateY(13%) scale(.88)' },
      ],
      { duration: 1030, easing: 'ease-in-out', fill: 'both' },
    );
    return () => lift?.cancel();
  }, [active, focusedTrack, reduced]);

  return (
    <section className="blind-box-stage" data-blind-box-stage aria-label="抽取区">
      <div className="blind-box-stage-head">
        <span>OMC–02　/　RECORD SELECTOR</span>
        <b data-blind-box-number>
          {boxId ? 'BOX № ' + twoDigits(boxId) : spinning ? 'SCANNING' : 'STANDBY'}
        </b>
      </div>
      <div className="blind-box-orbit" ref={host} data-blind-box-orbit>
        <canvas ref={canvas} aria-hidden="true" data-blind-box-machine />
        {focusedTrack && (
          <div
            ref={foreground}
            key={focusedTrack.key}
            className="blind-box-focus"
            data-blind-box-focus
          >
            <img src={safeCoverUrl(focusedTrack.coverUrl)} alt="" onError={replaceBrokenCover} />
            <div>
              <strong>{focusedTrack.title}</strong>
              <span>{focusedTrack.artist}</span>
            </div>
          </div>
        )}
      </div>
      <div className="blind-box-stage-foot">
        <div className="blind-box-count" role="group" aria-label="每箱歌曲数量">
          <span>每箱</span>
          {COUNTS.map((value) => (
            <button
              key={value}
              type="button"
              data-blind-box-count={value}
              disabled={busy}
              aria-pressed={value === count}
              onClick={(event) => {
                press(event.currentTarget);
                onCountChange(value);
              }}
            >
              {value}
            </button>
          ))}
          <span>首</span>
        </div>
        <button
          type="button"
          className="blind-box-draw"
          data-blind-box-draw
          disabled={busy}
          aria-label="抽取"
          onClick={(event) => {
            press(event.currentTarget);
            onDraw();
          }}
        >
          <svg width="17" height="17" viewBox="0 0 16 16" aria-hidden="true">
            <path
              stroke="currentColor"
              fill="none"
              strokeWidth="1.65"
              d="M1 4h2c4 0 5 8 9 8h3M12 9l3 3-3 3M1 12h2q2 0 3-2m4-5q1-1 2-1h3M12 1l3 3-3 3"
            />
          </svg>
          {spinning ? '抽取中' : busy ? '揭晓中' : '抽取'}
        </button>
      </div>
      <p className="blind-box-hint" data-blind-box-hint aria-live="polite">
        {hint ||
          (busy ? (
            '封面轨道正在转动，曲目即将揭晓…'
          ) : boxId ? (
            <button type="button" className="blind-box-inline-link" onClick={onViewTracks}>
              查看本箱曲目 ↓
            </button>
          ) : (
            '选择每箱曲数，按下抽取，封面轨道将逐首揭晓。'
          ))}
        {onNavigateUpload && (
          <button
            type="button"
            className="blind-box-inline-link"
            data-blind-box-upload
            onClick={onNavigateUpload}
          >
            去上传音乐
          </button>
        )}
      </p>
    </section>
  );
}
