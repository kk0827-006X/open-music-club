import { formatPlaybackTime as clock } from '../../../shared/format';
import { views, type View, type Profile } from './profile';
import type { Metrics } from './signal';

// 仪表与导出沿用同一套深色屏幕、琥珀色热谱和暖白刻度。
const colors = ['#151918', '#393125', '#9b4724', '#ec6924', '#ffb956', '#fff3ca'];
const palette = Array.from({ length: 256 }, (_, value) => {
  const pos = (value / 255) * (colors.length - 1);
  const i = Math.min(Math.floor(pos), colors.length - 2);
  const rgb = [1, 3, 5].map((k) => {
    const a = parseInt(colors[i].slice(k, k + 2), 16),
      b = parseInt(colors[i + 1].slice(k, k + 2), 16);
    return Math.round(a + (b - a) * (pos - i));
  });
  return 'rgb(' + rgb.join(',') + ')';
});
type Context = CanvasRenderingContext2D;
const ink = colors[0];
const gold = colors[4];
const heat = (v: number) => palette[Math.min(255, Math.max(0, Math.round(v * 255)))];

export function clear(ctx: Context) {
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

function column(
  ctx: Context,
  data: Float32Array,
  x: number,
  width: number,
  top: number,
  height: number,
) {
  const step = height / data.length;
  for (let k = 0; k < data.length; k++) {
    ctx.fillStyle = heat(data[k]);
    ctx.fillRect(
      x,
      top + Math.floor((data.length - 1 - k) * step),
      Math.ceil(width),
      Math.ceil(step),
    );
  }
}

export function liveCharts(bars: Context, waterfall: Context, rows: Float32Array) {
  clear(bars);
  const { width, height } = bars.canvas;
  const stride = width / 32;
  const gradient = bars.createLinearGradient(0, height, 0, 0);
  gradient.addColorStop(0, colors[2]);
  gradient.addColorStop(0.5, colors[3]);
  gradient.addColorStop(1, colors[5]);
  bars.fillStyle = gradient;
  for (let i = 0; i < 32; i++) {
    const h = Math.max(...rows.subarray(i * 4, i * 4 + 4)) * height;
    bars.fillRect(i * stride + 2, height - h, stride - 4, h);
  }
  bars.fillStyle = ink;
  for (let i = 0; i < height; i += 9) bars.fillRect(0, i, width, 2);
  const c = waterfall.canvas;
  waterfall.drawImage(c, -2, 0);
  column(waterfall, rows, c.width - 2, 2, 0, c.height);
}

export function readouts(metrics?: Metrics) {
  const decibels = (n?: number) => (n == null ? '—' : n <= -120 ? '−∞' : n.toFixed(1));
  return [
    ['估算速度', String(metrics?.bpm ?? '—'), 'BPM'],
    ['响度 RMS', decibels(metrics?.level), 'dBFS'],
    ['峰值', decibels(metrics?.peak), 'dBFS'],
    ['动态范围', metrics?.range?.toFixed(1) ?? '—', 'dB'],
  ];
}

function drawProfile(ctx: Context, p: Profile, view: View, top: number) {
  const w = ctx.canvas.width;
  ctx.fillStyle = ink;
  ctx.fillRect(0, top, w, 480);
  ctx.fillStyle = gold;
  const step = (2 * w) / p.wave.length;
  for (let i = 0; i < p.wave.length; i += 2)
    ctx.fillRect(
      Math.floor((i / 2) * step),
      top + 80 - 72 * p.wave[i + 1],
      Math.ceil(step),
      Math.max(1, (p.wave[i + 1] - p.wave[i]) * 72),
    );
  const columns = p.maps[view];
  columns.forEach((data, i) =>
    column(ctx, data, Math.floor((i * w) / columns.length), w / columns.length, top + 164, 316),
  );
  ctx.fillStyle = 'rgba(255,250,224,.14)';
  for (let i = 1; i < 8; i++) ctx.fillRect(Math.floor((i * w) / 8), top, 1, 480);
}

export function profileChart(ctx: Context, p: Profile, view: View) {
  drawProfile(ctx, p, view, 0);
}

export function exportProfile(p: Profile, view: View, title: string, artist: string) {
  const page = document.createElement('canvas');
  page.width = 1440;
  page.height = 1040;
  const ctx = page.getContext('2d');
  if (!ctx) return;
  clear(ctx);
  const print = (
    s: string,
    x: number,
    y: number,
    font = '24px monospace',
    color = gold,
    max = 1320,
  ) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(s, x, y, max);
  };
  print('OPEN MUSIC CLUB   /   AUDIO LAB', 60, 60);
  print(title, 60, 127, 'bold 52px sans-serif', colors[5]);
  print(artist, 60, 170, '28px sans-serif', colors[5], 850);
  print(views[view] + '   /   0:00 – ' + clock(p.seconds), 966, 170, '24px monospace', gold, 418);
  drawProfile(ctx, p, view, 200);
  for (let i = 0; i <= 4; i++)
    print(clock((p.seconds * i) / 4), Math.min(1330, Math.max(32, 360 * i - 30)), 720);
  readouts(p).forEach(([label, value, unit], i) => {
    print(label, 60 + 340 * i, 793);
    print(value + ' ' + unit, 60 + 340 * i, 844, 'bold 36px monospace', colors[5]);
  });
  print('分段 BPM   /   每 15 秒', 60, 916);
  p.segments.forEach((v, i) =>
    print(clock(i * 15) + '  ' + (v ?? '—'), 60 + i * 166, 970, '22px monospace', colors[5]),
  );
  const link = document.createElement('a');
  link.download = 'OMC-声纹档案-' + view + '.png';
  link.href = page.toDataURL('image/png');
  link.click();
}
