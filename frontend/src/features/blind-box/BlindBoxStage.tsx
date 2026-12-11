import { useEffect, useRef } from 'react';
import type { BlindBoxTrack } from '../../services/music/blind-box.ts';
import { safeCoverUrl } from '../../shared/music.ts';
import { replaceBrokenCover } from '../../shared/react/image.ts';
import { twoDigits } from './display.ts';

const COUNTS = [1, 3, 5] as const;
const ORBIT_SIZE = 18;
const IDLE_SPEED = 0.24;
const SPIN_SPEED = 7.5;
const TRACKS = [
  { radius: 0.44, squash: 0.42, direction: 1 },
  { radius: 0.27, squash: 0.34, direction: -1 },
];
const TILES = Array.from({ length: ORBIT_SIZE }, (_, index) => ({
  key: `tile-${index}`,
  color: (index % 8) + 1,
  track: TRACKS[index % 2],
  tilt: ((index * 37) % 15) - 7,
  angle: (index / ORBIT_SIZE) * Math.PI * 2 + (index % 2) * 0.22,
}));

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
  onNavigateUpload,
}: StageProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const tilesRef = useRef<Array<HTMLSpanElement | null>>([]);
  const anglesRef = useRef(TILES.map((tile) => tile.angle));
  const targetSpeed = useRef(IDLE_SPEED);
  useEffect(() => {
    targetSpeed.current = spinning ? SPIN_SPEED : IDLE_SPEED;
  }, [spinning]);

  // 用 DOM ref 更新轨道位置，避免每帧重渲染盲盒页面。
  useEffect(() => {
    const host = hostRef.current;
    if (!active || !host) return;

    let speed = IDLE_SPEED;
    const paint = (elapsed: number) => {
      const width = host.clientWidth || 640;
      const height = host.clientHeight || 320;
      TILES.forEach(({ track, tilt }, index) => {
        const tile = tilesRef.current[index];
        if (!tile) return;
        const angle = (anglesRef.current[index] += elapsed * speed * track.direction);
        const depth = (Math.sin(angle) + 1) / 2;
        const x = width / 2 + Math.cos(angle) * width * track.radius;
        const y = height / 2 + Math.sin(angle) * width * track.radius * track.squash;
        tile.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${(0.6 + 0.45 * depth).toFixed(3)}) rotate(${tilt}deg)`;
        tile.style.filter = `blur(${((1 - depth) * 4).toFixed(2)}px)`;
        tile.style.opacity = (0.5 + 0.5 * depth).toFixed(2);
        tile.style.zIndex = String(10 + Math.round(depth * 40));
      });
    };

    paint(0);
    if (reduced) {
      const resize = () => paint(0);
      window.addEventListener('resize', resize);
      return () => window.removeEventListener('resize', resize);
    }
    let frame = 0;
    let previousTime = performance.now();
    function tick(now: number) {
      const elapsed = Math.min(0.05, (now - previousTime) / 1000);
      previousTime = now;
      speed += (targetSpeed.current - speed) * Math.min(1, elapsed * 2.4);
      paint(elapsed);
      frame = window.requestAnimationFrame(tick);
    }
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [active, reduced]);

  return (
    <section
      className={`blind-box-stage${focusedTrack ? ' is-focusing' : ''}`}
      data-blind-box-stage
      aria-label="抽取区"
    >
      <div className="blind-box-stage-head">
        <span>封面轨道</span>
        {boxId && <b data-blind-box-number>第 {twoDigits(boxId)} 箱</b>}
      </div>
      <div className="blind-box-orbit" ref={hostRef} data-blind-box-orbit>
        {TILES.map((tile, index) => (
          <span
            key={tile.key}
            ref={(node) => {
              tilesRef.current[index] = node;
            }}
            className={`blind-box-orbit-cover blind-box-tone-g${tile.color}`}
            aria-hidden="true"
          />
        ))}
        {focusedTrack && (
          <div key={focusedTrack.key} className="blind-box-focus" data-blind-box-focus>
            <img src={safeCoverUrl(focusedTrack.coverUrl)} alt="" onError={replaceBrokenCover} />
            <p>
              {focusedTrack.title}
              <span>{focusedTrack.artist}</span>
            </p>
          </div>
        )}
        <button
          type="button"
          className="blind-box-draw"
          data-blind-box-draw
          disabled={busy}
          onClick={onDraw}
        >
          <span>抽取</span>
        </button>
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
              onClick={() => onCountChange(value)}
            >
              {value}
            </button>
          ))}
          <span>首</span>
        </div>
        <p className="blind-box-hint" data-blind-box-hint aria-live="polite">
          {hint || (busy ? '封面轨道正在飞转，马上揭晓…' : '点击抽取，封面轨道将依次揭晓曲目。')}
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
      </div>
    </section>
  );
}
