import { dynamicRange, measure, spectrumRows, tempo, type Metrics, type Pulse } from './signal';

export const sampleRate = 22050;
export const maxSeconds = 120;
export const views = { spectrum: '对数频谱', mel: 'Mel 频谱', mfcc: 'MFCC' };
export type View = keyof typeof views;
export type Profile = Metrics & {
  seconds: number;
  wave: Float32Array;
  maps: Record<View, Float32Array[]>;
  segments: (number | null)[];
};

// 汉宁窗、位反转与蝶形变换；每帧的功率谱同时供对数、Mel 和倒谱使用。
const size = 2048;
function createTransform() {
  const re = new Float64Array(size),
    im = new Float64Array(size);
  const order = Array.from({ length: size }, (_, i) =>
    parseInt(i.toString(2).padStart(11, '0').split('').reverse().join(''), 2),
  );
  const window = order.map((k) => 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (size - 1)));
  const cos = order.map((_, k) => Math.cos((-2 * Math.PI * k) / size));
  const sin = order.map((_, k) => Math.sin((-2 * Math.PI * k) / size));
  const power = new Float32Array(size / 2);
  return (samples: Float32Array, start: number) => {
    im.fill(0);
    for (let i = 0; i < size; i++) re[i] = (samples[start + order[i]] ?? 0) * window[i];
    for (let span = 2; span <= size; span *= 2) {
      for (let base = 0; base < size; base += span) {
        for (let j = 0; j < span / 2; j++) {
          const a = base + j,
            b = a + span / 2,
            k = (j * size) / span;
          const x = re[b] * cos[k] - im[b] * sin[k],
            y = re[b] * sin[k] + im[b] * cos[k];
          re[b] = re[a] - x;
          im[b] = im[a] - y;
          re[a] += x;
          im[a] += y;
        }
      }
    }
    for (let i = 0; i < power.length; i++) power[i] = (re[i] ** 2 + im[i] ** 2) * (4 / size) ** 2;
    return power;
  };
}

function spectralMaps(samples: Float32Array, rate: number) {
  const transform = createTransform();
  const maps: Profile['maps'] = { spectrum: [], mel: [], mfcc: [] };
  const filters = 40;
  const limit = Math.min(10000, rate / 2);
  const edges = Array.from({ length: filters + 2 }, (_, i) =>
    Math.round((700 * ((1 + limit / 700) ** (i / (filters + 1)) - 1) * size) / rate),
  );
  const columns = Math.min(480, Math.ceil(samples.length / (rate * 0.025)));
  for (let i = 0; i < columns; i++) {
    const power = transform(
      samples,
      Math.floor((Math.max(0, samples.length - size) * i) / Math.max(1, columns - 1)),
    );
    const rows = new Float32Array(128);
    spectrumRows(
      power.map((p) => 10 * Math.log10(p + 1e-12)),
      rate,
      rows,
    );
    maps.spectrum.push(rows);
    const logMel = Float32Array.from({ length: filters }, (_, j) => {
      const left = edges[j],
        peak = edges[j + 1],
        right = edges[j + 2];
      let sum = 0;
      for (let k = left; k < right; k++) {
        const scale = k < peak ? (k - left) / (peak - left) : (right - k) / (right - peak);
        sum += power[k] * scale;
      }
      return 10 * Math.log10(sum + 1e-12);
    });
    maps.mel.push(logMel.map((v) => Math.min(1, Math.max(0, (v + 85) / 85))));
    // 离散余弦变换去除仅反映总能量的第零项，展示带符号的 1–13 阶系数。
    const coeffs = Float32Array.from({ length: 13 }, (_, n) => {
      let value = 0;
      for (let j = 0; j < filters; j++)
        value += logMel[j] * Math.cos((Math.PI * (j + 0.5) * (n + 1)) / filters);
      return 0.5 + 0.5 * Math.tanh((value * Math.sqrt(2 / filters)) / 65);
    });
    maps.mfcc.push(coeffs);
  }
  return maps;
}

export function analyze(samples: Float32Array, rate = sampleRate): Profile {
  const pcm = samples.subarray(0, rate * maxSeconds);
  if (!pcm.length) throw new Error('音频没有可分析的采样');
  const seconds = pcm.length / rate;
  const count = Math.min(1000, pcm.length);
  const wave = new Float32Array(count * 2);
  for (let i = 0; i < pcm.length; i++) {
    const k = 2 * Math.floor((i * count) / pcm.length);
    wave[k] = Math.min(wave[k], pcm[i]);
    wave[k + 1] = Math.max(wave[k + 1], pcm[i]);
  }
  const levels: number[] = [],
    pulses: Pulse[] = [];
  const stride = Math.round(rate * 0.02);
  let bass = 0;
  const weight = 1 - Math.exp((-2 * Math.PI * 200) / rate);
  for (let i = 0; i < pcm.length; i += stride) {
    let power = 0;
    const end = Math.min(pcm.length, i + stride);
    for (let j = i; j < end; j++) {
      bass += weight * (pcm[j] - bass);
      power += bass * bass;
    }
    pulses.push({ time: i / rate, energy: Math.sqrt(power / (end - i)) });
    if (i % (stride * 5) === 0) levels.push(measure(pcm.subarray(i, i + stride * 5)).level);
  }
  const segments = Array.from({ length: Math.ceil(seconds / 15) }, (_, i) =>
    tempo(pulses.filter((f) => Math.floor(f.time / 15) === i)),
  );
  return {
    ...measure(pcm),
    range: dynamicRange(levels),
    bpm: tempo(pulses),
    segments,
    wave,
    seconds,
    maps: spectralMaps(pcm, rate),
  };
}
