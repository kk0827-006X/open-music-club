// 电平以数字满刻度为基准。静音单独显示，避免把数值下限当成有效读数。
export const db = (value: number) => 20 * Math.log10(Math.max(1e-6, value));

export function measure(samples: Float32Array) {
  let power = 0,
    peak = 0;
  for (const value of samples) {
    power += value * value;
    peak = Math.max(peak, Math.abs(value));
  }
  return { level: db(Math.sqrt(power / Math.max(1, samples.length))), peak: db(peak) };
}

export function dynamicRange(levels: number[]) {
  const sorted = levels.filter((v) => v > -60).sort((a, b) => a - b);
  if (sorted.length < 10) return null;
  const percentile = (p: number) => sorted[Math.floor((sorted.length - 1) * p)];
  return percentile(0.95) - percentile(0.1);
}

export type Pulse = { time: number; energy: number };

// 实时和分段共用峰间距估计。至少四个起音，弱信号和不规则峰不报速度。
export function tempo(frames: Pulse[]) {
  if (frames.length < 8) return null;
  let max = 0,
    mean = 0;
  for (const { energy } of frames) {
    max = Math.max(max, energy);
    mean += energy / frames.length;
  }
  if (max < 0.001 || max < mean * 1.12) return null;
  const peaks: Pulse[] = [];
  for (let i = 1; i < frames.length - 1; i++) {
    const f = frames[i];
    if (
      f.energy < mean + 0.1 * (max - mean) ||
      f.energy < frames[i - 1].energy ||
      f.energy <= frames[i + 1].energy
    )
      continue;
    const prev = peaks.at(-1);
    if (!prev || f.time - prev.time >= 0.26) peaks.push(f);
    else if (f.energy > prev.energy) peaks[peaks.length - 1] = f;
  }
  const gaps = peaks
    .slice(1)
    .map((f, i) => f.time - peaks[i].time)
    .filter((g) => g <= 1.5)
    .sort((a, b) => a - b);
  if (gaps.length < 3) return null;
  const mid = gaps[Math.floor(gaps.length / 2)];
  const regular = gaps.filter((g) => Math.abs(g - mid) < mid * 0.16);
  if (regular.length < Math.max(3, gaps.length * 0.55)) return null;
  let bpm = (60 * regular.length) / regular.reduce((a, b) => a + b, 0);
  if (bpm < 60) bpm *= 2;
  if (bpm > 180) bpm /= 2;
  return Math.round(bpm);
}

export function spectrumRows(bins: Float32Array, rate: number, rows: Float32Array) {
  const step = rate / (2 * bins.length);
  const index = (i: number) => Math.max(1, Math.round((40 * 250 ** (i / rows.length)) / step));
  for (let i = 0; i < rows.length; i++) {
    const start = index(i),
      end = Math.min(bins.length, Math.max(start + 1, index(i + 1)));
    let high = -Infinity;
    for (let k = start; k < end; k++) high = Math.max(high, bins[k]);
    rows[i] = Math.max(0, Math.min(1, (high + 85) / 65));
  }
}

export type Metrics = { level: number; peak: number; range: number | null; bpm: number | null };

export function liveMeter() {
  const pulses: Pulse[] = [];
  const levels: number[] = [];
  let last = -Infinity;
  const rows = new Float32Array(128);
  return {
    rows,
    sample(time: number, pcm: Float32Array, bins: Float32Array, rate: number): Metrics | null {
      const { level, peak } = measure(pcm);
      let energy = 0;
      for (let k = 1; k < bins.length && (k * rate) / (2 * bins.length) <= 200; k++)
        energy += 10 ** (bins[k] / 10);
      pulses.push({ time, energy: Math.sqrt(energy) });
      while (pulses.length && pulses[0].time < time - 8) pulses.shift();
      spectrumRows(bins, rate, rows);
      if (time - last < 0.1) return null;
      last = time;
      levels.push(level);
      if (levels.length > 300) levels.shift();
      return { level, peak, range: dynamicRange(levels), bpm: tempo(pulses) };
    },
  };
}
