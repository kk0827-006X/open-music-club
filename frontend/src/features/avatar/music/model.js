/**
 * 音乐小人模型（8 维特征 → 12 类风格）
 *
 * 纯 JS，无依赖：softmax 回归，全批量梯度下降。
 *   train(entries, classes) → weights
 *   predict(weights, features) → { top, confidence, probabilities }
 *   nearest(entries, features) → 最近邻回退
 */

const N_FEATURES = 8;

function softmax(z) {
  const max = Math.max.apply(null, z);
  const exps = z.map((v) => Math.exp(v - max));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  return exps.map((v) => v / sum);
}

/** 计算标准化参数 */
function computeStats(rows) {
  const mean = new Array(N_FEATURES).fill(0);
  const std = new Array(N_FEATURES).fill(0);
  for (const row of rows) for (let i = 0; i < N_FEATURES; i += 1) mean[i] += row[i];
  for (let i = 0; i < N_FEATURES; i += 1) mean[i] /= rows.length;
  for (const row of rows) for (let i = 0; i < N_FEATURES; i += 1) std[i] += (row[i] - mean[i]) ** 2;
  for (let i = 0; i < N_FEATURES; i += 1) std[i] = Math.sqrt(std[i] / rows.length) || 1;
  return { mean, std };
}

function standardize(features, mean, std) {
  return features.map((v, i) => (v - mean[i]) / std[i]);
}

/**
 * 训练 softmax 回归
 * @param {Array<{features:number[], style:string}>} entries
 * @param {Array<{id:string,name:string}>} classes
 */
function train(entries, classes, options) {
  const opts = Object.assign({ epochs: 900, lr: 0.6, l2: 0.001, seed: 42 }, options || {});
  const rows = entries.map((e) => e.features.slice(0, N_FEATURES));
  const stats = computeStats(rows);
  const X = rows.map((r) => standardize(r, stats.mean, stats.std));
  const labelIndex = new Map(classes.map((c, i) => [c.id, i]));
  const K = classes.length;

  // 初始化（固定种子，保证可复现）
  let seed = opts.seed;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  const W = Array.from({ length: N_FEATURES }, () => new Array(K).fill(0).map(() => rand() * 0.1));
  const b = new Array(K).fill(0);

  for (let epoch = 0; epoch < opts.epochs; epoch += 1) {
    const gradW = Array.from({ length: N_FEATURES }, () => new Array(K).fill(0));
    const gradB = new Array(K).fill(0);

    for (let n = 0; n < X.length; n += 1) {
      const z = new Array(K).fill(0);
      for (let i = 0; i < N_FEATURES; i += 1) {
        for (let k = 0; k < K; k += 1) z[k] += X[n][i] * W[i][k];
      }
      for (let k = 0; k < K; k += 1) z[k] += b[k];
      const p = softmax(z);
      const y = labelIndex.get(entries[n].style);
      for (let k = 0; k < K; k += 1) {
        const err = p[k] - (k === y ? 1 : 0);
        gradB[k] += err;
        for (let i = 0; i < N_FEATURES; i += 1) gradW[i][k] += err * X[n][i];
      }
    }

    const scale = 1 / X.length;
    for (let i = 0; i < N_FEATURES; i += 1) {
      for (let k = 0; k < K; k += 1) {
        W[i][k] -= opts.lr * (gradW[i][k] * scale + opts.l2 * W[i][k]);
      }
    }
    for (let k = 0; k < K; k += 1) b[k] -= opts.lr * gradB[k] * scale;
  }

  const weights = {
    featureOrder: [
      'bpm',
      'energy',
      'dynamics',
      'mode',
      'lowRatio',
      'brightness',
      'flatness',
      'onsetDensity',
    ],
    classes,
    mean: stats.mean,
    std: stats.std,
    W,
    b,
    trainedOn: entries.length,
  };
  weights.accuracy = evaluate(weights, entries);
  return weights;
}

const TEMPERATURE = 1.8;

function predict(weights, features) {
  const x = standardize(features.slice(0, N_FEATURES), weights.mean, weights.std);
  const K = weights.classes.length;
  const z = new Array(K).fill(0);
  for (let i = 0; i < N_FEATURES; i += 1) {
    for (let k = 0; k < K; k += 1) z[k] += x[i] * weights.W[i][k];
  }
  // 温度缩放：把过度自信的 logits 压平，避免出现 100% 的假置信
  for (let k = 0; k < K; k += 1) z[k] = (z[k] + weights.b[k]) / TEMPERATURE;
  const probs = softmax(z);
  const ranking = probs
    .map((p, k) => ({ id: weights.classes[k].id, name: weights.classes[k].name, probability: p }))
    .sort((a, b) => b.probability - a.probability);
  return {
    top: ranking[0],
    confidence: ranking[0].probability,
    probabilities: ranking,
    margin: ranking.length > 1 ? ranking[0].probability - ranking[1].probability : 1,
  };
}

/** 最近邻回退：用知识库条目直接匹配 */
function nearest(entries, features) {
  let best = null;
  for (const entry of entries) {
    let dist = 0;
    for (let i = 0; i < N_FEATURES; i += 1) dist += (entry.features[i] - features[i]) ** 2;
    dist = Math.sqrt(dist);
    if (!best || dist < best.distance) best = { entry, distance: dist };
  }
  return best;
}

function evaluate(weights, entries) {
  let correct = 0;
  for (const entry of entries) {
    const result = predict(weights, entry.features);
    if (result.top.id === entry.style) correct += 1;
  }
  return correct / entries.length;
}

export { predict, nearest, train };
