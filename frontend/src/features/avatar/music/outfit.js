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
  const features = weights.featureOrder.map((key) => summary[key]);
  const prediction = predict(weights, features);
  // 第一名不足三成时，用知识库中距离最近的样本选择风格。
  const id =
    prediction.confidence < 0.3
      ? nearest(knowledge.entries, features).entry.style
      : prediction.top.id;
  const style = weights.classes.find((item) => item.id === id);
  const { avatar } = generateOutfit(features, id, { salt });
  return { avatar, label: style.name };
}
