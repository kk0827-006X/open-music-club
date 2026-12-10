import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type WheelEvent,
} from 'react';
import { useReducedMotion } from '../hooks.ts';
import { IconButton } from '../ui.tsx';

export type AccordionGalleryItem = {
  id: number;
  label: string;
  description: string;
  artwork: ReactNode;
  buttonData?: Record<`data-${string}`, string | number>;
};

type Props = {
  items: AccordionGalleryItem[];
  onOpen(id: number, trigger: HTMLButtonElement): void;
};

const narrowQuery = '(max-width: 680px)';
const subscribeNarrow = (notify: () => void) => {
  const media = window.matchMedia(narrowQuery);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
};
const readNarrow = () => window.matchMedia(narrowQuery).matches;
const wrap = (index: number, count: number) => ((index % count) + count) % count;
type Direction = -1 | 1;
type Drag = { pointerId: number; startX: number; startY: number; moved: boolean };

// 基于 React Bits Accordion Gallery，许可证见同目录 LICENSE.md。
export function AccordionGallery({ items, onOpen }: Props) {
  const narrow = useSyncExternalStore(subscribeNarrow, readNarrow, () => false);
  const reduced = useReducedMotion();
  const track = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef(new Map<number, HTMLButtonElement>());
  const focusTarget = useRef<number | null>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const lastMouse = useRef<{ x: number; y: number } | null>(null);
  const lastWheel = useRef(-Infinity);
  const [selected, setSelected] = useState(items[0]?.id);
  const [navigation, setNavigation] = useState({ start: 0, direction: 0 });
  const count = items.length;
  const visibleCount = Math.min(count, narrow ? 3 : 5);
  const visible = Array.from(
    { length: visibleCount },
    (_, index) => items[wrap(navigation.start + index, count)],
  );
  const active = Math.max(
    0,
    visible.findIndex((item) => item.id === selected),
  );
  const expandRatio = narrow ? 0.66 : 0.52;
  const grow = visibleCount > 1 ? (expandRatio * (visibleCount - 1)) / (1 - expandRatio) : 1;

  function move(direction: Direction, focus = false) {
    if (count < 2) return;
    const next = items[wrap(navigation.start + active + direction, count)];
    focusTarget.current = focus ? next.id : null;
    setSelected(next.id);
    setNavigation({ start: wrap(navigation.start + direction, count), direction });
  }

  useLayoutEffect(() => {
    if (focusTarget.current !== null) {
      buttonRefs.current.get(focusTarget.current)?.focus({ preventScroll: true });
      focusTarget.current = null;
    }
    if (reduced || !navigation.direction) return;
    const animation = track.current?.animate?.(
      [{ transform: `translateX(${navigation.direction * 32}px)` }, { transform: 'translateX(0)' }],
      { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    return () => animation?.cancel();
  }, [navigation, reduced]);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (count < 2 || !event.isPrimary || event.button !== 0) return;
    suppressClick.current = false;
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
  }

  function updateDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;
    if (!gesture.moved) {
      if (Math.abs(deltaX) < 10 || Math.abs(deltaX) <= Math.abs(deltaY)) return;
      gesture.moved = true;
      suppressClick.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (!reduced) {
      const distance = Math.max(-72, Math.min(72, deltaX * 0.65));
      event.currentTarget.style.setProperty('--ag-drag', `${distance}px`);
    }
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    drag.current = null;
    event.currentTarget.style.removeProperty('--ag-drag');
    const distance = event.clientX - gesture.startX;
    if (event.type === 'pointerup' && gesture.moved && Math.abs(distance) >= 40) {
      move(distance < 0 ? 1 : -1);
    }
  }

  function scroll(event: WheelEvent<HTMLDivElement>) {
    const delta = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
    if (Math.abs(delta) < 10 || (!event.shiftKey && Math.abs(delta) <= Math.abs(event.deltaY)))
      return;
    const now = performance.now();
    if (now - lastWheel.current < 260) return;
    lastWheel.current = now;
    move(delta > 0 ? 1 : -1);
  }

  return (
    <div className="ag-carousel" role="group" aria-label="回忆卡片画廊">
      <div className="ag-carousel__viewport">
        <div
          className="accordion-gallery"
          ref={track}
          onPointerDown={startDrag}
          onPointerMove={updateDrag}
          onPointerLeave={(event) => {
            if (!drag.current?.moved) finishDrag(event);
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          onWheel={scroll}
          onClickCapture={(event) => {
            if (suppressClick.current && event.detail !== 0) {
              suppressClick.current = false;
              event.stopPropagation();
            }
          }}
        >
          {visible.map((item, index) => {
            const isActive = index === active;
            const rotation = isActive ? 0 : index < active ? 6 : -6;
            const drift = isActive ? 0 : Math.max(-1.5, Math.min(1.5, active - index)) * 8;
            const style = {
              '--ag-grow': isActive ? grow : 1,
              '--ag-rotation': `${rotation}deg`,
              '--ag-drift': `${drift}px`,
            } as CSSProperties;
            return (
              <button
                {...item.buttonData}
                key={item.id}
                ref={(node) => {
                  if (node) buttonRefs.current.set(item.id, node);
                  else buttonRefs.current.delete(item.id);
                }}
                type="button"
                className="ag-panel"
                aria-haspopup="dialog"
                aria-current={isActive ? 'true' : undefined}
                aria-label={item.label}
                aria-description={item.description}
                style={style}
                onPointerMove={(event) => {
                  if (drag.current || event.pointerType !== 'mouse' || event.buttons !== 0) return;
                  const { clientX: x, clientY: y } = event;
                  if (lastMouse.current?.x === x && lastMouse.current.y === y) return;
                  lastMouse.current = { x, y };
                  setSelected(item.id);
                }}
                onFocus={() => setSelected(item.id)}
                onKeyDown={(event) => {
                  if (count < 2 || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight'))
                    return;
                  event.preventDefault();
                  move(event.key === 'ArrowLeft' ? -1 : 1, true);
                }}
                onClick={(event) => onOpen(item.id, event.currentTarget)}
              >
                <span className="ag-panel__frame" aria-hidden="true">
                  <span className="ag-panel__media">{item.artwork}</span>
                  <span className="ag-panel__overlay" />
                </span>
                <span className="ag-panel__label" aria-hidden="true">
                  <span className="ag-panel__bar" />
                  <span className="ag-panel__text">
                    <strong>{item.label}</strong>
                    <small>{item.description}</small>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {count > 1 && (
        <div className="ag-carousel__controls">
          <IconButton
            icon="left"
            aria-label="上一张卡片"
            title="上一张卡片"
            onClick={() => move(-1)}
          />
          <IconButton
            icon="right"
            aria-label="下一张卡片"
            title="下一张卡片"
            onClick={() => move(1)}
          />
        </div>
      )}
    </div>
  );
}
