import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { drawReflection } from './reflective-card-surface.ts';

export function ReflectiveCard({ children }: { children: ReactNode }) {
  const surface = useRef<HTMLSpanElement>(null);
  const reflection = useRef<HTMLSpanElement>(null);
  const frame = useRef(0);

  function reset() {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    surface.current?.style.removeProperty('--rc-rotate-x');
    surface.current?.style.removeProperty('--rc-rotate-y');
    reflection.current?.replaceChildren();
  }

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const lightLayer = reflection.current;
    motion.addEventListener('change', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      motion.removeEventListener('change', reset);
      document.removeEventListener('visibilitychange', reset);
      reset();
      lightLayer?.replaceChildren();
    };
  }, []);

  function track(event: PointerEvent<HTMLSpanElement>) {
    if (
      event.pointerType !== 'mouse' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    if (!width || !height) return;
    const x = ((event.clientX - left) / width) * 2 - 1;
    const y = ((event.clientY - top) / height) * 2 - 1;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      surface.current?.style.setProperty('--rc-rotate-x', `${y * 6}deg`);
      surface.current?.style.setProperty('--rc-rotate-y', `${-x * 6}deg`);
      if (reflection.current) drawReflection(reflection.current, width, height, x, y);
    });
  }

  return (
    <span className="fp-reflective-card" onPointerMove={track} onPointerLeave={reset}>
      <span className="fp-reflective-surface" ref={surface}>
        {children}
        <span className="fp-reflective-light" ref={reflection} aria-hidden="true" />
      </span>
    </span>
  );
}
