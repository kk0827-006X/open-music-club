import type { PenPal, PostCity } from '../../services/post-office.ts';
import { WORLD_LAND_PATHS, WORLD_MAP_SIZE } from './world-path-data.ts';

const { width, height, latTop, latBottom } = WORLD_MAP_SIZE;
const meridians = Array.from({ length: 11 }, (_, index) => ((index + 1) * width) / 12);
const parallels = [-40, -20, 0, 20, 40, 60, 80].map(
  (latitude) => ((latTop - latitude) / (latTop - latBottom)) * height,
);

function project(city: PostCity) {
  return {
    x: ((city.lon + 180) / 360) * width,
    y: ((latTop - city.lat) / (latTop - latBottom)) * height,
  };
}

function routePath(from: PostCity, to: PostCity) {
  const start = project(from);
  const end = project(to);
  if (from.id === to.id) {
    return `M${start.x} ${start.y} c-24 -30 24 -30 0 0`;
  }

  // 跨日期变更线时从地图两侧接续，保持两段属于同一条航线。
  const delta = end.x - start.x;
  const wrap = Math.abs(delta) > width / 2 ? -Math.sign(delta) * width : 0;
  const endX = end.x + wrap;
  const lift = Math.min(80, Math.max(9, Math.hypot(endX - start.x, end.y - start.y) * 0.24));
  const controlY = Math.max(4, (start.y + end.y) / 2 - lift);
  const segment = (shift: number) =>
    `M${start.x + shift} ${start.y} Q${(start.x + endX) / 2 + shift} ${controlY} ${endX + shift} ${end.y}`;
  return wrap ? `${segment(0)} ${segment(-wrap)}` : segment(0);
}

function placeCityLabels(cities: PostCity[]) {
  const points = cities.map((city) => ({ city, ...project(city) })).sort((a, b) => a.y - b.y);
  const labels = [];
  for (const point of points) {
    let labelY = Math.max(14, point.y - 10);
    for (const previous of labels) {
      if (Math.abs(point.x - previous.x) < 68 && Math.abs(labelY - previous.labelY) < 17) {
        labelY = previous.labelY + 17;
      }
    }
    labels.push({ ...point, labelY, labelOnLeft: point.x > width - 95 });
  }
  return labels;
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
  const catalog = new Map(cities.map((city) => [city.id, city]));
  const origin = catalog.get(cityId);
  const routes = new Map<string, { city: PostCity; letters: number }>();
  for (const penPal of penPals) {
    if (penPal.hiddenIdentity || !penPal.cityId) continue;
    const city = catalog.get(penPal.cityId);
    if (!city) continue;
    const letters = penPal.sent + penPal.received;
    routes.set(city.id, { city, letters: (routes.get(city.id)?.letters ?? 0) + letters });
  }

  if (!origin || routes.size === 0) {
    return (
      <div className="post-route-empty">
        {cityId
          ? '有笔友设置所在城市后，航线就会出现在这里。'
          : '选择你的所在城市后，即可查看笔友航线。'}
      </div>
    );
  }

  const routesList = [...routes.values()];
  const labels = placeCityLabels([
    origin,
    ...routesList.map(({ city }) => city).filter((city) => city.id !== origin.id),
  ]);
  const letterCount = routesList.reduce((total, route) => total + route.letters, 0);

  return (
    <figure className="post-route-map-wrap">
      <svg
        className="post-route-map"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="笔友航线总览"
      >
        <rect className="post-route-ocean" width={width} height={height} />
        <g className="post-route-land">
          {WORLD_LAND_PATHS.map((path, index) => (
            <path key={index} d={path} />
          ))}
        </g>
        <g className="post-route-grid">
          {meridians.map((x) => (
            <line key={x} x1={x} x2={x} y2={height} />
          ))}
          {parallels.map((y) => (
            <line key={y} y1={y} x2={width} y2={y} />
          ))}
        </g>
        {routesList.map(({ city, letters }) => (
          <path
            className="post-route-arc"
            key={city.id}
            data-route-city={city.id}
            d={routePath(origin, city)}
          >
            <title>{`${origin.name} ↔ ${city.name} · ${letters} 封`}</title>
          </path>
        ))}
        {labels.map(({ city, x, y, labelY, labelOnLeft }) => (
          <g key={city.id}>
            <circle className="post-route-halo" cx={x} cy={y} r={city.id === origin.id ? 9 : 6} />
            <circle className="post-route-core" cx={x} cy={y} r={city.id === origin.id ? 4 : 3} />
            <text
              className="post-route-label"
              x={x + (labelOnLeft ? -9 : 9)}
              y={labelY}
              textAnchor={labelOnLeft ? 'end' : 'start'}
            >
              {city.name}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className="post-route-summary">{`${routes.size} 条航线 · ${letterCount} 封信`}</figcaption>
    </figure>
  );
}
