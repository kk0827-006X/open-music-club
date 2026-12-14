/**
 * 音乐特征提取（浏览器端，Web Audio + 自写 FFT）
 *
 * extractFeatures(mono, sampleRate) → {
 *   bpm, energy, dynamics, mode, lowRatio, brightness, flatness, onsetDensity
 * }
 * 全部归一化到 0~1，与知识库 / 模型输入一致。
 */
const SR = 11025;
const N_FFT = 2048;
const HOP = 512;

/* ---------- FFT ---------- */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + len / 2] * curRe - im[i + k + len / 2] * curIm;
        const vIm = re[i + k + len / 2] * curIm + im[i + k + len / 2] * curRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

const hann = new Float32Array(N_FFT);
for (let i = 0; i < N_FFT; i += 1) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N_FFT - 1));

/* ---------- 工具 ---------- */
const clamp01 = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const percentile = (arr, p) => {
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))] || 0;
};

function resample(mono, from, to) {
  if (from === to) return mono;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(mono.length / ratio));
  for (let i = 0; i < out.length; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    out[i] = (mono[idx] || 0) * (1 - frac) + (mono[idx + 1] || 0) * frac;
  }
  return out;
}

/* ---------- 主流程 ---------- */
export function extractFeatures(mono, sampleRate) {
  const signal = resample(mono, sampleRate, SR);
  const frames = Math.floor((signal.length - N_FFT) / HOP);

  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const binHz = SR / N_FFT;

  let centroidSum = 0;
  let flatSum = 0;
  let lowSum = 0;
  let totalSum = 0;
  let frameCount = 0;
  const rmsFrames = [];
  const fluxFrames = [];
  const chroma = new Float64Array(12);
  let prevMag = null;

  for (let f = 0; f < frames; f += 1) {
    const start = f * HOP;
    for (let i = 0; i < N_FFT; i += 1) {
      re[i] = signal[start + i] * hann[i];
      im[i] = 0;
    }
    fft(re, im);

    const mag = new Float64Array(N_FFT / 2);
    let sum = 0;
    let weighted = 0;
    let logSum = 0;
    let low = 0;
    let sampleSq = 0;

    for (let k = 1; k < N_FFT / 2; k += 1) {
      const power = re[k] * re[k] + im[k] * im[k];
      mag[k] = Math.sqrt(power);
      const hz = k * binHz;
      sum += power;
      logSum += Math.log(power + 1e-12);
      if (hz >= 300 && hz <= 5000) weighted += power * hz;
      if (hz >= 40 && hz <= 250) low += power;
    }
    for (let i = 0; i < N_FFT; i += 1) {
      const v = signal[start + i];
      sampleSq += v * v;
    }

    if (sum > 0) {
      let bandPower = 0;
      for (let k = 1; k < N_FFT / 2; k += 1) {
        const hz = k * binHz;
        if (hz >= 300 && hz <= 5000) bandPower += re[k] * re[k] + im[k] * im[k];
      }
      centroidSum += weighted / (bandPower || 1);
      flatSum += Math.exp(logSum / (N_FFT / 2 - 1)) / (sum / (N_FFT / 2 - 1) + 1e-12);
      lowSum += low;
      totalSum += sum;
      frameCount += 1;
    }
    rmsFrames.push(Math.sqrt(sampleSq / N_FFT));

    // 频谱通量（起音检测）
    let flux = 0;
    if (prevMag) {
      for (let k = 1; k < N_FFT / 2; k += 1) {
        const diff = mag[k] - prevMag[k];
        if (diff > 0) flux += diff;
      }
    }
    fluxFrames.push(flux);
    prevMag = mag;

    // 色度（12 半音）
    for (let k = 1; k < N_FFT / 2; k += 1) {
      const hz = k * binHz;
      if (hz < 80 || hz > 2000) continue;
      const midi = 69 + 12 * Math.log2(hz / 440);
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      chroma[pc] += mag[k] * mag[k];
    }
  }

  if (!frameCount) throw new Error('音频太短，无法提取特征');

  // 亮度：谱质心 → 对数归一
  const centroid = centroidSum / frameCount;
  const brightness = clamp01(Math.log(Math.max(150, centroid) / 150) / Math.log(6000 / 150));

  // 低频占比
  const lowRatio = clamp01((lowSum / totalSum) * 1.4);

  // 谱平坦度
  const flatRaw = flatSum / frameCount;
  const flatness = clamp01((Math.log10(flatRaw + 1e-6) + 2.0) / 1.6);

  // 能量：RMS 的 dBFS → 0~1
  const rmsAvg = rmsFrames.reduce((a, b) => a + b, 0) / rmsFrames.length;
  const dbfs = 20 * Math.log10(rmsAvg + 1e-9);
  const energy = clamp01((dbfs + 45) / 45);

  // 动态范围：P95 - P10（dB）→ 0~1
  const p95 = 20 * Math.log10(percentile(rmsFrames, 0.95) + 1e-9);
  const p10 = 20 * Math.log10(percentile(rmsFrames, 0.1) + 1e-9);
  const dynamics = clamp01((p95 - p10) / 35);

  // 起音密度：通量峰值数 / 秒 → 0~1（8 个/秒封顶）
  const fluxMax = Math.max(...fluxFrames) || 1;
  let onsets = 0;
  for (let i = 1; i < fluxFrames.length - 1; i += 1) {
    const v = fluxFrames[i] / fluxMax;
    if (v > 0.25 && v > fluxFrames[i - 1] / fluxMax && v >= fluxFrames[i + 1] / fluxMax)
      onsets += 1;
  }
  const seconds = (frames * HOP) / SR;
  const onsetDensity = clamp01(onsets / seconds / 8);

  // 节拍：对 RMS 包络做自相关，搜索 60~180 BPM
  const envRate = SR / HOP;
  const fluxMean = fluxFrames.reduce((a, b) => a + b, 0) / (fluxFrames.length || 1);
  const env = fluxFrames.map((v) => v - fluxMean);
  let bestLag = 0;
  let bestScore = -Infinity;
  const minLag = Math.floor((60 / 170) * envRate);
  const maxLag = Math.floor((60 / 70) * envRate);
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let score = 0;
    for (let i = 0; i + lag < env.length; i += 1) score += env[i] * env[i + lag];
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  const bpmRaw = bestLag ? 60 / (bestLag / envRate) : 0;
  const bpm = clamp01((bpmRaw - 60) / 120);

  // 调式：大调 / 小调模板相关
  const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const chromaSum = Array.from(chroma).reduce((a, b) => a + b, 0) || 1;
  const normChroma = Array.from(chroma).map((v) => v / chromaSum);
  // 用皮尔逊相关系数比较（对整体能量不敏感），比点积更稳
  const pearson = (a, b) => {
    const ma = a.reduce((x, y) => x + y, 0) / a.length;
    const mb = b.reduce((x, y) => x + y, 0) / b.length;
    let num = 0;
    let da = 0;
    let db = 0;
    for (let i = 0; i < a.length; i += 1) {
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    return num / (Math.sqrt(da * db) || 1);
  };
  let bestMajor = -Infinity;
  let bestMinor = -Infinity;
  for (let root = 0; root < 12; root += 1) {
    const rotated = new Array(12);
    for (let i = 0; i < 12; i += 1) rotated[i] = normChroma[(i + root) % 12];
    bestMajor = Math.max(bestMajor, pearson(rotated, MAJOR));
    bestMinor = Math.max(bestMinor, pearson(rotated, MINOR));
  }
  const mode = bestMajor >= bestMinor ? 1 : 0;

  return {
    bpm: round(bpm),
    energy: round(energy),
    dynamics: round(dynamics),
    mode,
    lowRatio: round(lowRatio),
    brightness: round(brightness),
    flatness: round(flatness),
    onsetDensity: round(onsetDensity),
    raw: {
      bpm: Math.round(bpmRaw),
      centroidHz: Math.round(centroid),
      dbfs: Number(dbfs.toFixed(1)),
      dynamicDb: Number((p95 - p10).toFixed(1)),
      onsetsPerSec: Number((onsets / seconds).toFixed(1)),
    },
  };
}

function round(v) {
  return Math.round(v * 1000) / 1000;
}
