// 笔友航线图：离线等距圆柱投影世界地图 + 球面弧线，使用原生 React SVG 渲染。
import type { PenPalRoute } from '../../services/post-office.ts';
import { WORLD_LAND_PATHS, WORLD_MAP_SIZE } from './world-path-data.ts';

const WIDTH = WORLD_MAP_SIZE.width;
const HEIGHT = WORLD_MAP_SIZE.height;
const LAT_TOP = WORLD_MAP_SIZE.latTop;
const LAT_BOTTOM = WORLD_MAP_SIZE.latBottom;

function project(lon: number, lat: number): [number, number] {
  const x = ((lon + 180) / 360) * WIDTH;
  const y = ((LAT_TOP - lat) / (LAT_TOP - LAT_BOTTOM)) * HEIGHT;
  return [x, Math.max(0, Math.min(HEIGHT, y))];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function RouteMap({ route }: { route: PenPalRoute }) {
  const mine = route.me.city;
  const theirs = route.penPalCity;
  if (!mine || !theirs) {
    const hints: string[] = [];
    if (route.missingCity.me) hints.push('你还没有设置所在城市');
    if (route.missingCity.penPal) hints.push(`${route.penPal.nickname} 还没有设置所在城市`);
    return (
      <div className="post-route-empty">
        <p>{hints.length ? '要画出航线，需要先补齐城市：' : '还没有可展示的航线。'}</p>
        {hints.length > 0 && (
          <ul>
            {hints.map((hint) => (
              <li key={hint}>{hint}</li>
            ))}
          </ul>
        )}
        <p className="post-route-hint">
          可以在「笔友档案」顶部直接选择所在城市；双方都设置后，这里会自动展示连接图。
        </p>
      </div>
    );
  }

  const [x1, y1] = project(mine.lon, mine.lat);
  const [x2, y2] = project(theirs.lon, theirs.lat);
  const midX = (x1 + x2) / 2;
  const midY = (y1 + y2) / 2;
  const spanX = clamp(Math.abs(x2 - x1) * 2.6, WIDTH * 0.14, WIDTH);
  const spanY = clamp(Math.abs(y2 - y1) * 3.4, HEIGHT * 0.32, HEIGHT);
  const viewBox = {
    x: clamp(midX - spanX / 2, 0, WIDTH - spanX),
    y: clamp(midY - spanY / 2, 0, HEIGHT - spanY),
    width: spanX,
    height: spanY,
  };

  const lonLines: number[] = [];
  for (let lon = -180; lon <= 180; lon += 30) {
    const [x] = project(lon, 0);
    if (x >= viewBox.x - 4 && x <= viewBox.x + viewBox.width + 4) lonLines.push(x);
  }
  const latLines: number[] = [];
  for (let lat = -60; lat <= 80; lat += 20) {
    const [, y] = project(0, lat);
    if (y >= viewBox.y - 4 && y <= viewBox.y + viewBox.height + 4) latLines.push(y);
  }

  const arcs = route.letters.slice(0, 12).map((letter, index) => {
    const offset = ((index % 5) - 2) * 0.045;
    const cx = midX + (y2 - y1) * offset;
    const cy = midY - (x2 - x1) * offset;
    const latest = index === 0 && route.letters.length > 0;
    const path = `M${x1.toFixed(1)} ${y1.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    return (
      <path
        key={letter.id}
        className={`post-route-arc${latest ? ' is-latest' : ''}`}
        data-direction={letter.direction}
        d={path}
      >
        {latest && (
          <animate
            attributeName="stroke-dashoffset"
            from="0"
            to="-28"
            dur="2.2s"
            repeatCount="indefinite"
          />
        )}
      </path>
    );
  });

  const labelOffset = 12;
  return (
    <svg
      className="post-route-map"
      viewBox={`${viewBox.x.toFixed(1)} ${viewBox.y.toFixed(1)} ${viewBox.width.toFixed(1)} ${viewBox.height.toFixed(1)}`}
      role="img"
      aria-label={`${mine.name} 到 ${theirs.name} 的信件航线`}
    >
      <rect
        className="post-route-ocean"
        x={viewBox.x}
        y={viewBox.y}
        width={viewBox.width}
        height={viewBox.height}
        rx="6"
      />
      <g className="post-route-land">
        {WORLD_LAND_PATHS.map((path, index) => (
          <path key={index} d={path} />
        ))}
      </g>
      <g className="post-route-grid">
        {lonLines.map((x) => (
          <line
            key={`lon-${x.toFixed(1)}`}
            x1={x.toFixed(1)}
            y1={viewBox.y.toFixed(1)}
            x2={x.toFixed(1)}
            y2={(viewBox.y + viewBox.height).toFixed(1)}
          />
        ))}
        {latLines.map((y) => (
          <line
            key={`lat-${y.toFixed(1)}`}
            x1={viewBox.x.toFixed(1)}
            y1={y.toFixed(1)}
            x2={(viewBox.x + viewBox.width).toFixed(1)}
            y2={y.toFixed(1)}
          />
        ))}
      </g>
      <g className="post-route-arcs">{arcs}</g>
      <g className="post-route-points">
        <circle className="post-route-halo" cx={x1.toFixed(1)} cy={y1.toFixed(1)} r="9" />
        <circle className="post-route-core" cx={x1.toFixed(1)} cy={y1.toFixed(1)} r="3.2" />
        <text
          className="post-route-label"
          x={(x1 + labelOffset).toFixed(1)}
          y={(y1 - labelOffset).toFixed(1)}
        >
          {mine.name}
        </text>
        <circle className="post-route-halo" cx={x2.toFixed(1)} cy={y2.toFixed(1)} r="9" />
        <circle className="post-route-core" cx={x2.toFixed(1)} cy={y2.toFixed(1)} r="3.2" />
        <text
          className="post-route-label"
          x={(x2 + labelOffset).toFixed(1)}
          y={(y2 - labelOffset).toFixed(1)}
        >
          {theirs.name}
        </text>
      </g>
    </svg>
  );
}
