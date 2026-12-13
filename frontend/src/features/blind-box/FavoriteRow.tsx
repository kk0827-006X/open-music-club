import { animate, motion, useMotionValue } from 'motion/react';
import { useCallback, useEffect, useRef, type PointerEvent } from 'react';
import type { BlindBoxSummary } from '../../services/music/blind-box.ts';
import { FALLBACK_COVER, safeCoverUrl } from '../../shared/music.ts';
import { useDismissOnOutsidePointer, useReducedMotion } from '../../shared/react/hooks.ts';
import { replaceBrokenCover } from '../../shared/react/image.ts';
import { IconButton } from '../../shared/react/ui.tsx';
import { formatStamp, twoDigits } from './display.ts';

const REVEAL = 84;
const SLOP = 6;

// 正常范围内跟手，越过两端后阻力逐渐增大，最多再移动 14 像素。
export function resistSwipe(offset: number) {
  const edge = Math.max(-REVEAL, Math.min(0, offset));
  return edge + 14 * Math.tanh((offset - edge) / 28);
}

interface RowProps {
  box: BlindBoxSummary;
  index: number;
  revealed: boolean;
  busy: boolean;
  saving: boolean;
  onReveal: (id: number | null) => void;
  onOpen: (id: number) => void;
  onUnfavorite: (id: number) => void;
}

export function FavoriteRow({
  box,
  index,
  revealed,
  busy,
  saving,
  onReveal,
  onOpen,
  onUnfavorite,
}: RowProps) {
  const row = useRef<HTMLLIElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const gesture = useRef<{ id: number; left: number; top: number; start: number } | null>(null);
  const dragged = useRef(false);
  const wheelTimer = useRef<number | undefined>(undefined);
  const x = useMotionValue(0);
  const reduced = useReducedMotion();
  const covers = box.covers.length ? box.covers.slice(0, 3) : [FALLBACK_COVER];

  const snap = useCallback(() => {
    const target = revealed ? -REVEAL : 0;
    if (reduced || x.get() === target) x.jump(target);
    else
      animate(x, target, { type: 'spring', stiffness: 470, damping: 32, mass: 0.7, velocity: 0 });
  }, [revealed, reduced, x]);

  const settle = useCallback(() => {
    const show = x.get() <= -REVEAL / 2;
    if (show === revealed) snap();
    else onReveal(show ? box.id : null);
  }, [box.id, onReveal, revealed, snap, x]);

  useEffect(() => {
    snap();
    return () => x.stop();
  }, [snap, x]);
  useDismissOnOutsidePointer(
    revealed,
    (target) => !!row.current?.contains(target),
    () => onReveal(null),
  );

  // 触控板双指横滑只接管横向滚动，保留纵向滚动和双指缩放。
  useEffect(() => {
    const node = row.current;
    if (!node || busy || saving) {
      gesture.current = null;
      snap();
      return;
    }
    function wheel(event: WheelEvent) {
      if (gesture.current || event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY))
        return;
      event.preventDefault();
      opener.current?.focus({ preventScroll: true });
      x.stop();
      x.set(resistSwipe(x.get() - event.deltaX * (event.deltaMode === 1 ? 16 : 1)));
      window.clearTimeout(wheelTimer.current);
      wheelTimer.current = window.setTimeout(settle, 110);
    }
    node.addEventListener('wheel', wheel, { passive: false });
    return () => {
      node.removeEventListener('wheel', wheel);
      window.clearTimeout(wheelTimer.current);
    };
  }, [busy, saving, settle, snap, x]);

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || busy || saving) return;
    window.clearTimeout(wheelTimer.current);
    event.currentTarget.setPointerCapture(event.pointerId);
    dragged.current = false;
    gesture.current = {
      id: event.pointerId,
      left: event.clientX,
      top: event.clientY,
      start: x.get(),
    };
  }

  function move(event: PointerEvent<HTMLLIElement>) {
    const press = gesture.current;
    if (!press || press.id !== event.pointerId) return;
    const dx = event.clientX - press.left;
    const dy = event.clientY - press.top;
    if (!dragged.current) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return;
      dragged.current = true;
      if (Math.abs(dy) >= Math.abs(dx)) {
        gesture.current = null;
        snap();
        return;
      }
      x.stop();
    }
    x.set(resistSwipe(press.start + dx));
  }

  function finish(event: PointerEvent<HTMLLIElement>) {
    if (gesture.current?.id !== event.pointerId) return;
    gesture.current = null;
    if (dragged.current && event.type === 'pointerup') settle();
    else snap();
  }

  return (
    <li
      ref={row}
      data-revealed={revealed}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onClickCapture={(event) => {
        // 松手产生的合成点击既不能开箱，也不能触发刚露出的垃圾桶。
        if (dragged.current && event.detail > 0) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          window.clearTimeout(wheelTimer.current);
          if (revealed) onReveal(null);
          else snap();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' && !busy && !saving) {
          event.preventDefault();
          remove.current?.focus({ preventScroll: true });
        } else if (revealed && (event.key === 'ArrowRight' || event.key === 'Escape')) {
          event.preventDefault();
          onReveal(null);
          opener.current?.focus({ preventScroll: true });
        }
      }}
    >
      <motion.div className="blind-box-favorite-slide" style={{ x }}>
        <button
          type="button"
          ref={opener}
          className="blind-box-favorite-open"
          data-blind-box-open={box.id}
          aria-label={`打开第 ${index + 1} 个收藏盲盒`}
          title="左滑或按左方向键显示取消收藏按钮"
          disabled={busy}
          onPointerDown={start}
          onClick={() => (revealed ? onReveal(null) : onOpen(box.id))}
        >
          <span className="blind-box-favorite-index">{twoDigits(index + 1)}</span>
          <span className="blind-box-favorite-covers">
            {covers.map((cover, coverIndex) => (
              <img
                key={coverIndex}
                src={safeCoverUrl(cover)}
                alt=""
                draggable={false}
                loading="lazy"
                onError={replaceBrokenCover}
              />
            ))}
          </span>
          <span className="blind-box-favorite-copy">
            <b>
              {box.styleLabel} · {box.trackCount} 首
            </b>
            <small>
              {box.titles[0] || '—'}
              {box.trackCount > 1 ? ' 等' : ''}
            </small>
          </span>
          <time>{formatStamp(box.favoritedAt)}</time>
        </button>
        <IconButton
          ref={remove}
          icon="trash"
          className="blind-box-favorite-remove"
          data-blind-box-unfavorite={box.id}
          aria-label={`取消收藏第 ${index + 1} 个盲盒`}
          title="取消收藏"
          disabled={busy || saving}
          onPointerDown={start}
          onFocus={() => onReveal(box.id)}
          onClick={() => {
            if (!revealed) return;
            // 失败后仍可在原行重试，避免键盘焦点留在移出视口的按钮上。
            opener.current?.focus({ preventScroll: true });
            onReveal(null);
            onUnfavorite(box.id);
          }}
        />
      </motion.div>
    </li>
  );
}
