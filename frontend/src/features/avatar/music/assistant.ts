import { catalog } from '../model.ts';
import { outfitFromFeatures } from './outfit.js';
import knowledge from './knowledge.json';
import weights from './weights.json';
import type { SongAnalysis } from './use-song-outfit.ts';

export const features: Record<string, string> = {
  bpm: '节奏速度',
  energy: '能量',
  dynamics: '动态范围',
  mode: '调式',
  lowRatio: '低频占比',
  brightness: '明亮度',
  flatness: '频谱平坦度',
  onsetDensity: '起音密度',
};

export function reasons({ config, decisions, keepTheme, locks }: SongAnalysis) {
  // 同一部件可能有修正记录，取最终决定，与实际保留的部件核对。
  const final = new Map(decisions.map((item) => [item.key, item]));
  return Array.from(final.values(), ({ key, slot, value, why }) => {
    const id = config[key];
    const name =
      key === 'theme'
        ? catalog.themes.find((item) => item.id === id)?.name
        : key === 'hair'
          ? catalog.hair.find((item) => item.id === id)?.name
          : catalog.parts[key].find((item) => item.id === id)?.label;
    const retained = key === 'theme' ? keepTheme : locks.includes(key === 'hair' ? 'head' : key);
    const reason = retained
      ? key === 'theme'
        ? '已保留原配色'
        : '已锁定，保留原搭配'
      : value === id
        ? why
        : '保留原搭配';
    return { title: slot + ' · ' + (name ?? '未穿戴'), reason };
  });
}

type Values = Record<string, number>;
export type Adjust = (values: Values | null, reroll?: boolean) => SongAnalysis | undefined;
export type Answer = {
  reply: string;
  values?: Values | null;
  reroll?: boolean;
  workshop?: boolean;
};
const help =
  '可以问「为什么是这个风格」「为什么这么搭」「怎么更像爵士」，也可以说「变成摇滚」「提高亮度」「把能量调到 0.8」「换一套」「恢复原样」「打开换装工坊」。';
const percent = (n: number) => (n * 100).toFixed(1) + '%';
const styles = [...knowledge.styles].sort((a, b) => b.name.length - a.name.length);

function explain(a: SongAnalysis) {
  const top = a.probabilities[0];
  const index = weights.classes.findIndex((item) => item.id === top.id);
  const drivers = weights.featureOrder
    .map((key, i) => ({
      key,
      contribution: ((a.features[key] - weights.mean[i]) / weights.std[i]) * weights.W[i][index],
    }))
    .filter((item) => item.contribution > 0)
    .sort((a, b) => b.contribution - a.contribution);
  const names = drivers
    .slice(0, 2)
    .map(({ key }) => features[key])
    .join('、');
  return (
    '《' +
    a.title +
    '》当前预测最高为' +
    top.name +
    '（' +
    percent(top.probability) +
    '）。' +
    (names ? names + '对该风格的评分提升最大。' : '') +
    (a.fallback ? '最高概率低于 30%，按知识库最相近的样本选用' + a.label + '穿搭。' : '')
  );
}

function profile(id: string, name: string): Values {
  const entries = knowledge.entries.filter((item) => item.style === id);
  const target = Object.fromEntries(
    knowledge.featureOrder.map((key, i) => {
      const mean = entries.reduce((sum, item) => sum + item.features[i], 0) / entries.length;
      return [key, key === 'mode' ? Math.round(mean) : Math.round(mean * 1000) / 1000];
    }),
  );
  // 档案中的调式是连续值，滑块只有两档。用实际分类和回退逻辑核对取整结果。
  if (outfitFromFeatures(target, 0).label === name) return target;
  const alternate = { ...target, mode: 1 - target.mode };
  return outfitFromFeatures(alternate, 0).label === name ? alternate : target;
}

const aliases: Record<string, string> = {
  速度: 'bpm',
  节奏: 'bpm',
  亮度: 'brightness',
  低频: 'lowRatio',
  动态: 'dynamics',
  平坦度: 'flatness',
  起音: 'onsetDensity',
};
function parameter(text: string, values: Values): Answer | undefined {
  const mode = text.match(/^(?:把调式)?(?:切换到|切换为|变成|调成|改成|设为|换成)(大调|小调)$/);
  if (mode)
    return {
      reply: '已切换到' + mode[1] + '。',
      values: { ...values, mode: mode[1] === '大调' ? 1 : 0 },
    };
  const command = text.match(
    /^(?:把|将)?(.+?)(?:调到|调为|设为|设置为|改为|=)(\d*\.?\d+)(%|bpm)?$/,
  );
  const relative = text.match(/^(提高|调高|增加|降低|调低|减少)(.+)$/);
  const name =
    command?.[1] ??
    relative?.[2] ??
    text.replace(/^(?:当前|现在的?)/, '').replace(/(?:是?多少)?\??$/, '');
  const key =
    Object.keys(features).find((k) => features[k] === name || k.toLowerCase() === name) ??
    (Object.hasOwn(aliases, name) ? aliases[name] : undefined);
  if (!key) return;
  const format = (n: number) =>
    key === 'mode'
      ? n
        ? '大调'
        : '小调'
      : key === 'bpm'
        ? Math.round(60 + n * 120) + ' BPM'
        : n.toFixed(3);
  if (!command && !relative) return { reply: features[key] + '为' + format(values[key]) + '。' };
  if (key === 'mode') return { reply: '请说「切换到大调」或「切换到小调」。' };
  let value = Number(command?.[2]);
  if (relative)
    value = Math.max(
      0,
      Math.min(1, values[key] + (/^(提高|调高|增加)$/.test(relative[1]) ? 0.1 : -0.1)),
    );
  else if (command?.[3] === '%') value /= 100;
  else if (key === 'bpm' && (value > 1 || command?.[3] === 'bpm')) value = (value - 60) / 120;
  else if (command?.[3] === 'bpm') return { reply: '只有节奏速度支持 BPM。' };
  if (!(value >= 0 && value <= 1))
    return {
      reply: key === 'bpm' ? '速度范围为 60 至 180 BPM。' : '请输入 0 到 1 之间的数值或百分比。',
    };
  value = Math.round(value * 1000) / 1000;
  return {
    reply: features[key] + '已调到' + format(value) + '。',
    values: { ...values, [key]: value },
  };
}

export function answer(input: string, a: SongAnalysis): Answer {
  const text = input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s/g, '')
    .replace(/^(?:请帮我|请|帮我)/, '')
    .replace(/[。!]+$/, '');
  if (/^(你好|帮助|怎么用|你能做什么|hello|hi)\??$/.test(text)) return { reply: help };
  if (/^(打开|去|跳转到?)换装工坊$/.test(text)) return { reply: '打开换装工坊', workshop: true };
  if (/^(换一套|再来一套|换套衣服|换一套衣服|随机搭配)$/.test(text))
    return { reply: '保留音乐特征，已换一套。', values: a.features, reroll: true };
  if (/^(重置|恢复(?:原样|原始特征|歌曲(?:原始)?特征|原始穿搭))$/.test(text))
    return { reply: '已恢复歌曲原始特征和穿搭。', values: null };
  if (/(为什么|为何|怎么).*(搭|穿|衣服|上装|鞋|配色)|穿搭依据/.test(text))
    return {
      reply: reasons(a)
        .map((item) => item.title + '，' + item.reason)
        .join('\n'),
    };
  const adjustment = parameter(text, a.features);
  if (adjustment) return adjustment;
  const style = styles.find(
    ({ id, name }) => text.includes(name.toLowerCase()) || text.includes(id),
  );
  if (style) {
    if (
      /^(变成|换成|切换到|调成|改成|设为)/.test(text) &&
      [style.name.toLowerCase(), style.id].includes(
        text.replace(/^(变成|换成|切换到|调成|改成|设为)/, '').replace(/风格$/, ''),
      )
    )
      return {
        reply: '已套用' + style.name + '的参考特征。',
        values: profile(style.id, style.name),
      };
    if (/(怎么|如何|怎样).*(像|接近|变)/.test(text)) {
      const target = profile(style.id, style.name);
      const tips = Object.keys(target)
        .sort((x, y) => Math.abs(target[y] - a.features[y]) - Math.abs(target[x] - a.features[x]))
        .filter((key) => target[key] !== a.features[key])
        .slice(0, 3)
        .map((key) =>
          key === 'mode'
            ? target.mode
              ? '切换到大调'
              : '切换到小调'
            : (target[key] > a.features[key] ? '提高' : '降低') + features[key],
        );
      return {
        reply: tips.length
          ? '可以' + tips.join('、') + '。也可以说「变成' + style.name + '」。'
          : '当前已是该风格的参考特征。',
      };
    }
    const rank = a.probabilities.findIndex((item) => item.id === style.id);
    if (rank >= 0)
      return {
        reply:
          style.name +
          '概率为' +
          percent(a.probabilities[rank].probability) +
          '，排名第 ' +
          (rank + 1) +
          '。' +
          (/为什么|为何/.test(text) ? explain(a) : ''),
      };
  }
  if (/风格|为什么|为何|分析|状态|总结|什么歌/.test(text)) return { reply: explain(a) };
  return { reply: '没有识别这条指令。' + help };
}
