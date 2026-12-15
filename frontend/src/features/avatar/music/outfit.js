// 适配 jy111-ctrl/zyr-open-music-club 的音乐小人模型（7abdf327）。
import { extractFeatures } from './features.js';
import { generateOutfit } from './generator.js';
import { predict, nearest } from './model.js';
import knowledge from './knowledge.json' with { type: 'json' };
import weights from './weights.json' with { type: 'json' };

export function musicOutfit(pcm, sampleRate, salt) {
  const summary = extractFeatures(pcm, sampleRate);
  if (!Number.isFinite(summary.raw.dbfs) || summary.raw.dbfs < -80)
    throw new Error('没有可分析的声音');
  const values = Object.fromEntries(weights.featureOrder.map((key) => [key, summary[key]]));
  return outfitFromFeatures(values, salt, summary.raw.bpm);
}

// 调节时只重算分类与搭配，沿用本次分析的随机种子。
export function outfitFromFeatures(values, salt, bpm = Math.round(60 + values.bpm * 120)) {
  const features = weights.featureOrder.map((key) => values[key]);
  if (features.some((value) => !Number.isFinite(value) || value < 0 || value > 1))
    throw new Error('音乐特征超出有效范围');
  const prediction = predict(weights, features);
  // 第一名不足三成时，用知识库中距离最近的样本选择风格。
  const fallback = prediction.confidence < 0.3;
  const id = fallback ? nearest(knowledge.entries, features).entry.style : prediction.top.id;
  const style = weights.classes.find((item) => item.id === id);
  const { avatar, decisions } = generateOutfit(features, id, { salt });
  return {
    avatar,
    label: style.name,
    decisions,
    fallback,
    features: values,
    bpm,
    salt,
    probabilities: prediction.probabilities,
  };
}
