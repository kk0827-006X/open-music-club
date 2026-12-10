import { useEffect, useMemo, useRef, useState } from 'react';
import type { PenPal, PostCity } from '../../services/post-office.ts';

type CityRoute = { city: PostCity; letters: number };

function Globe({ origin, routes }: { origin: PostCity; routes: CityRoute[] }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof window.WebGL2RenderingContext !== 'function') {
      setStatus('unavailable');
      return;
    }

    let active = true;
    let dispose: (() => void) | undefined;
    setStatus('loading');
    void import('./routeGlobeScene.ts')
      .then(({ mountRouteGlobe }) => {
        if (!active) return;
        dispose = mountRouteGlobe(
          host,
          origin,
          routes.map(({ city }) => city),
          () => {
            if (!active) return;
            dispose?.();
            dispose = undefined;
            setStatus('unavailable');
          },
        );
        setStatus('ready');
      })
      .catch(() => {
        if (active) setStatus('unavailable');
      });
    return () => {
      active = false;
      dispose?.();
    };
  }, [origin, routes]);

  return (
    <>
      <div
        ref={hostRef}
        className="post-route-globe"
        role="region"
        aria-label="笔友航线总览，拖动或按方向键旋转，鼠标滚轮缩放地球"
        tabIndex={status === 'ready' ? 0 : undefined}
        hidden={status !== 'ready'}
      />
      {status !== 'ready' && (
        <p className="post-route-empty" role="status">
          {status === 'loading'
            ? '正在加载地球…'
            : '当前设备无法显示 3D 地球，可以查看下方的航线统计。'}
        </p>
      )}
    </>
  );
}

export function RouteMap({
  cityId,
  cities,
  penPals,
}: {
  cityId: string;
  cities: PostCity[];
  penPals: PenPal[];
}) {
  const { origin, routes } = useMemo(() => {
    const catalog = new Map(cities.map((city) => [city.id, city]));
    const routes = new Map<string, CityRoute>();
    for (const penPal of penPals) {
      if (penPal.hiddenIdentity || !penPal.cityId) continue;
      const city = catalog.get(penPal.cityId);
      if (!city) continue;
      const letters = penPal.sent + penPal.received;
      routes.set(city.id, { city, letters: (routes.get(city.id)?.letters ?? 0) + letters });
    }
    return { origin: catalog.get(cityId), routes: [...routes.values()] };
  }, [cityId, cities, penPals]);

  if (!origin || routes.length === 0) {
    return (
      <div className="post-route-empty">
        {cityId
          ? '有笔友设置所在城市后，航线就会出现在这里。'
          : '选择你的所在城市后，即可查看笔友航线。'}
      </div>
    );
  }

  const letterCount = routes.reduce((total, route) => total + route.letters, 0);
  return (
    <div className="post-route-globe-card">
      <Globe origin={origin} routes={routes} />
      <details className="post-route-summary">
        <summary>{`${routes.length} 条航线 · ${letterCount} 封信`}</summary>
        <ul>
          {routes.map(({ city, letters }) => (
            <li
              key={city.id}
              data-route-city={city.id}
            >{`${origin.name} ↔ ${city.name} · ${letters} 封`}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
