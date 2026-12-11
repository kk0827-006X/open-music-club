import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useReducedMotion } from '../../shared/react/hooks.ts';
import { replaceBrokenCover } from '../../shared/react/image.ts';
import type { ShelfAlbum, ShelfScene } from './recommend-shelf-scene';

export function RecommendShelf({
  active,
  albums,
  open,
  onOpen,
  onClose,
  panelId,
  children,
}: {
  active: boolean;
  albums: readonly ShelfAlbum[];
  open: string | null;
  onOpen(key: string): void;
  onClose(): void;
  panelId: string;
  children?: ReactNode;
}) {
  const reduced = useReducedMotion();
  const rail = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ShelfScene | null>(null);
  const currentAlbums = useRef(albums);
  const previousOrder = useRef<string[]>([]);
  const centerKey = useRef<string | undefined>(undefined);
  const currentView = useRef({ open, reduced });
  const draw = useRef<() => void>(() => {});
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const drag = useRef<{ id: number; start: number; scroll: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const wheelAt = useRef(-Infinity);
  const [rendered, setRendered] = useState(false);
  const [center, setCenter] = useState(Math.min(2, albums.length - 1));
  currentAlbums.current = albums;
  currentView.current = { open, reduced };

  const go = useCallback(
    (index: number, behavior: ScrollBehavior = reduced ? 'instant' : 'smooth') => {
      const element = rail.current;
      const button = cards.current[index];
      if (!element || !button) return;
      const rect = button.getBoundingClientRect();
      const bounds = element.getBoundingClientRect();
      element.scrollTo?.({
        left: element.scrollLeft + rect.left + rect.width / 2 - bounds.left - bounds.width / 2,
        behavior,
      });
      centerKey.current = button.dataset.discoverAlbum;
      setCenter(index);
    },
    [reduced],
  );

  function onScroll() {
    const bounds = rail.current?.getBoundingClientRect();
    if (!bounds?.width) return;
    let nearest = Infinity;
    let next = 0;
    cards.current.forEach((card, index) => {
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const distance = Math.abs(rect.left + rect.width / 2 - bounds.left - bounds.width / 2);
      if (distance >= nearest) return;
      nearest = distance;
      next = index;
    });
    centerKey.current = cards.current[next]?.dataset.discoverAlbum;
    setCenter(next);
    draw.current();
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? albums.length - 1
          : Object.hasOwn(offsets, event.key)
            ? Math.max(0, Math.min(albums.length - 1, index + offsets[event.key]))
            : undefined;
    if (next === undefined) return;
    event.preventDefault();
    cards.current[next]?.focus({ preventScroll: true });
    go(next);
  }

  const order = albums.map(({ key }) => key).join(' ');
  useLayoutEffect(() => {
    if (!active) return;
    const keys = order.split(' ');
    const previous = previousOrder.current;
    const key = centerKey.current;
    const index = key ? keys.indexOf(key) : -1;
    previousOrder.current = keys;
    if (drag.current?.moved) return;
    if (index === -1) go(keys.length > 4 ? 2 : 0, 'instant');
    else if (key && previous.indexOf(key) !== index) go(index, 'instant');
  }, [active, go, order]);

  useEffect(() => {
    const element = rail.current;
    if (!active || !element) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY))
        return;
      const direction = Math.sign(event.deltaY);
      const next = center + direction;
      if (next < 0 || next >= albums.length) return;
      event.preventDefault();
      if (event.timeStamp - wheelAt.current < 190) return;
      wheelAt.current = event.timeStamp;
      go(next);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [active, albums.length, center, go]);

  useEffect(() => {
    if (!active || !open) return;
    function closeOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      cards.current[albums.findIndex(({ key }) => key === open)]?.focus({ preventScroll: true });
      onClose();
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [active, albums, onClose, open]);

  useEffect(() => {
    const surface = canvas.current;
    const scroller = rail.current;
    if (
      !active ||
      !surface ||
      !scroller ||
      typeof WebGL2RenderingContext === 'undefined' ||
      typeof ResizeObserver === 'undefined'
    )
      return;
    const controller = new AbortController();
    let frame = 0;
    const stopRendering = () => setRendered(false);
    const redraw = () => {
      if (!scene.current || frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const boxes = [...scroller.querySelectorAll<HTMLElement>('[data-shelf-cover]')];
        const view = currentView.current;
        if (scene.current?.draw(boxes, surface.getBoundingClientRect(), view.open, view.reduced))
          redraw();
      });
    };
    const resize = () => {
      const { width, height } = surface.getBoundingClientRect();
      if (width && height) {
        scene.current?.resize(width, height);
        redraw();
      }
    };
    const observer = new ResizeObserver(resize);
    surface.addEventListener('webglcontextlost', stopRendering);
    draw.current = redraw;
    void import('./recommend-shelf-scene')
      .then(({ createShelfScene }) => createShelfScene(surface, controller.signal))
      .then((instance) => {
        if (controller.signal.aborted) {
          instance.dispose();
          return;
        }
        scene.current = instance;
        instance.setAlbums(currentAlbums.current, redraw);
        observer.observe(surface);
        resize();
        setRendered(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) stopRendering();
      });
    return () => {
      controller.abort();
      observer.disconnect();
      surface.removeEventListener('webglcontextlost', stopRendering);
      window.cancelAnimationFrame(frame);
      scene.current?.dispose();
      scene.current = null;
      draw.current = () => {};
      setRendered(false);
    };
  }, [active]);

  useEffect(() => {
    scene.current?.setAlbums(currentAlbums.current, draw.current);
    draw.current();
  });

  return (
    <section
      className="discover-shelf"
      aria-label="推荐合辑"
      data-discover-shelf-open={Boolean(open)}
      onClick={(event) => {
        if (event.target === event.currentTarget && open) onClose();
      }}
    >
      <div className="discover-shelf-window" data-discover-render={rendered ? '3d' : 'flat'}>
        <canvas className="discover-shelf-canvas" aria-hidden="true" ref={canvas} />
        <div
          className="discover-shelf-rail"
          ref={rail}
          onScroll={onScroll}
          onClickCapture={(event) => {
            if (suppressClick.current && event.detail > 0) {
              suppressClick.current = false;
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            if (!rendered || event.detail === 0) return;
            if (!(event.target instanceof Element)) return;
            if (event.target.closest('[data-shelf-label]')) return;
            const key = scene.current?.pick(event.clientX, event.clientY);
            if (key) {
              event.stopPropagation();
              const index = albums.findIndex((album) => album.key === key);
              cards.current[index]?.focus({ preventScroll: true });
              go(index);
              onOpen(key);
            } else if (open) {
              event.stopPropagation();
              onClose();
            }
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget && open) onClose();
          }}
          onPointerDown={(event) => {
            suppressClick.current = false;
            if (event.pointerType !== 'mouse' || event.button !== 0) return;
            drag.current = {
              id: event.pointerId,
              start: event.clientX,
              scroll: event.currentTarget.scrollLeft,
              moved: false,
            };
          }}
          onPointerMove={(event) => {
            const state = drag.current;
            if (!state || state.id !== event.pointerId || !event.buttons) return;
            const delta = event.clientX - state.start;
            if (!state.moved && Math.abs(delta) < 7) return;
            if (!state.moved) {
              state.moved = true;
              suppressClick.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
              event.currentTarget.dataset.dragging = 'true';
            }
            event.currentTarget.scrollLeft = state.scroll - delta;
          }}
          onLostPointerCapture={(event) => {
            drag.current = null;
            delete event.currentTarget.dataset.dragging;
            go(center);
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
        >
          {albums.map(({ key, title, cover, count }, index) => (
            <button
              key={key}
              className="discover-shelf-album"
              type="button"
              data-discover-album={key}
              data-centered={index === center}
              aria-expanded={key === open}
              aria-controls={key === open ? panelId : undefined}
              ref={(element) => {
                cards.current[index] = element;
              }}
              onKeyDown={(event) => onKeyDown(event, index)}
              onClick={() => {
                go(index);
                onOpen(key);
              }}
            >
              <span className="discover-shelf-cover" data-shelf-cover={key}>
                <img src={cover} alt="" draggable={false} onError={replaceBrokenCover} />
              </span>
              <strong data-shelf-label>{title}</strong>
              <span className="discover-shelf-count" data-shelf-label>
                {count} 首
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="discover-shelf-controls">
        <button
          type="button"
          onClick={() => go(center - 1)}
          disabled={center <= 0}
          aria-label="上一张合辑"
        >
          ‹
        </button>
        <button
          type="button"
          onClick={() => go(center + 1)}
          disabled={center >= albums.length - 1}
          aria-label="下一张合辑"
        >
          ›
        </button>
      </div>
      {children}
    </section>
  );
}
