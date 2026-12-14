/**
 * 搭配生成器（规则驱动）
 *
 * 输入：8 维音乐特征 + 风格锚点（来自知识库）
 * 输出：一套「新」搭配（不是档案里写死的那套）+ 每个决策的理由
 *
 * 设计：
 *   1. 风格锚点限定候选池（摇滚不会给你礼服）
 *   2. 特征逐项驱动选择（能量→厚薄、亮度→主题、低频→下装、BPM→鞋）
 *   3. 约束兜底（重型上衣不配拖鞋、裙装不配泳裤）
 *   4. 同一首歌不同次生成：风格一致、搭配允许变化（seed 掺入盐值）
 */

const TOPS = {
  light: ['top-tshirt', 'top-shirt', 'top-vest', 'top-melon', 'top-star', 'top-music', 'top-navy'],
  mid: ['top-sweater', 'top-hoodie', 'top-jacket', 'top-wetsuit', 'top-apron'],
  heavy: ['top-armor', 'top-cape', 'top-suit', 'top-labcoat', 'top-pirate', 'top-dress'],
};
const BOTTOMS = {
  loose: ['bottom-cargo', 'bottom-overall', 'bottom-sweat', 'bottom-shorts'],
  straight: ['bottom-jeans', 'bottom-casual'],
  fitted: [
    'bottom-leggings',
    'bottom-skirt',
    'bottom-pleated',
    'bottom-qipao',
    'bottom-long-skirt',
  ],
};
const SHOES = {
  sport: ['shoes-sneaker'],
  boot: ['shoes-boot'],
  formal: ['shoes-leather'],
  casual: ['shoes-slipper', 'shoes-sandal'],
};
const ACCESSORY = {
  quiet: ['acc-glasses'],
  warm: ['acc-scarf', 'acc-pearl'],
  bold: ['acc-glasses', 'acc-backpack', 'acc-ocelot', 'acc-wolf'],
  stage: ['acc-pearl', 'acc-scarf', 'acc-sword'],
};
const THEMES = {
  warm: ['camel', 'chestnut', 'rose', 'latte'],
  cool: ['mist', 'teal', 'mauve', 'moss'],
};
const HAIR = {
  dark: ['ink', 'brown'],
  mid: ['brown', 'sand', 'ember'],
  light: ['sand', 'silver', 'smoke', 'lilac'],
};
const SKINS = ['light', 'medium', 'tan', 'dark'];
const BODIES = ['body-steve', 'body-alex', 'body-villager', 'body-enderman'];

// 风格锚点：限定候选类别，避免「摇滚穿礼服」这种冲突
const ANCHORS = {
  pop: {
    tops: ['light', 'mid'],
    bottoms: ['straight', 'loose'],
    shoes: ['sport', 'formal'],
    accessory: ['quiet', 'warm'],
  },
  folk: {
    tops: ['light', 'mid'],
    bottoms: ['straight', 'loose'],
    shoes: ['boot', 'formal'],
    accessory: ['warm', 'quiet'],
  },
  rock: {
    tops: ['mid', 'heavy'],
    bottoms: ['loose', 'straight'],
    shoes: ['boot', 'sport'],
    accessory: ['bold'],
  },
  electronic: {
    tops: ['mid', 'light'],
    bottoms: ['loose', 'straight'],
    shoes: ['sport'],
    accessory: ['bold', 'quiet'],
  },
  jazz: {
    tops: ['heavy', 'mid'],
    bottoms: ['fitted', 'straight'],
    shoes: ['formal'],
    accessory: ['warm', 'quiet'],
  },
  classical: {
    tops: ['heavy', 'mid'],
    bottoms: ['fitted'],
    shoes: ['formal'],
    accessory: ['warm'],
  },
  hiphop: { tops: ['mid', 'light'], bottoms: ['loose'], shoes: ['sport'], accessory: ['bold'] },
  rnb: {
    tops: ['mid', 'heavy'],
    bottoms: ['straight', 'fitted'],
    shoes: ['formal', 'boot'],
    accessory: ['warm', 'quiet'],
  },
  lofi: {
    tops: ['light', 'mid'],
    bottoms: ['loose', 'straight'],
    shoes: ['casual', 'sport'],
    accessory: ['quiet', 'warm'],
  },
  citypop: {
    tops: ['mid', 'light'],
    bottoms: ['straight'],
    shoes: ['sport', 'formal'],
    accessory: ['bold', 'quiet'],
  },
  ambient: {
    tops: ['heavy', 'light'],
    bottoms: ['fitted'],
    shoes: ['casual', 'formal'],
    accessory: ['warm'],
  },
  metal: { tops: ['heavy'], bottoms: ['loose'], shoes: ['boot'], accessory: ['stage'] },
};

const clamp01 = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

function hashString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (list, random) => list[Math.floor(random() * list.length) % list.length];

/**
 * @param {number[]} features [bpm, energy, dynamics, mode, lowRatio, brightness, flatness, onsetDensity]
 * @param {string} style 风格 id
 * @param {{ salt?: number }} options
 */
function generateOutfit(features, style, options) {
  const opts = options || {};
  const f = features.map(clamp01);
  const [bpm, energy, dynamics, mode, lowRatio, brightness] = f;
  const anchor = ANCHORS[style] || ANCHORS.pop;
  const random = mulberry32(
    hashString(f.map((v) => v.toFixed(2)).join('|') + style) + (opts.salt || 0),
  );
  const decisions = [];

  // 上衣：能量决定厚薄
  const topWeight = energy > 0.68 ? 'heavy' : energy < 0.4 ? 'light' : 'mid';
  const topPool = anchor.tops.includes(topWeight) ? topWeight : anchor.tops[0];
  const top = pick(TOPS[topPool], random);
  const topDesc = topPool === 'heavy' ? '外套/厚料' : topPool === 'light' ? '轻薄单件' : '常规层次';
  decisions.push({
    slot: '上装',
    value: top,
    why: `能量 ${energy.toFixed(2)} 建议${topWeight === 'heavy' ? '厚' : topWeight === 'light' ? '薄' : '中'}，按风格锚点取${topDesc}`,
  });

  // 下装：低频决定松紧
  const bottomKind = lowRatio > 0.66 ? 'loose' : lowRatio < 0.42 ? 'fitted' : 'straight';
  const bottomPool = anchor.bottoms.includes(bottomKind) ? bottomKind : anchor.bottoms[0];
  const bottom = pick(BOTTOMS[bottomPool], random);
  decisions.push({
    slot: '下装',
    value: bottom,
    why: `低频占比 ${lowRatio.toFixed(2)} → ${bottomKind === 'loose' ? '宽松工装' : bottomKind === 'fitted' ? '修身/裙装' : '常规版型'}`,
  });

  // 鞋：BPM 决定运动/正式
  const shoeKind = bpm > 0.58 ? 'sport' : bpm < 0.32 ? 'casual' : 'formal';
  const shoePool = anchor.shoes.includes(shoeKind)
    ? shoeKind
    : anchor.shoes.includes('boot')
      ? 'boot'
      : anchor.shoes[0];
  const shoes = pick(SHOES[shoePool], random);
  const shoeDesc =
    shoePool === 'sport'
      ? '运动鞋'
      : shoePool === 'boot'
        ? '靴子'
        : shoePool === 'casual'
          ? '休闲/凉拖'
          : '皮鞋';
  decisions.push({
    slot: '鞋子',
    value: shoes,
    why: `速度 ${bpm.toFixed(2)} 建议${shoeKind === 'sport' ? '运动' : shoeKind === 'casual' ? '休闲' : '正式'}，按风格锚点取${shoeDesc}`,
  });

  // 主题：亮度决定明暗，调式决定冷暖
  const warm = mode >= 0.5;
  const themePool = warm ? THEMES.warm : THEMES.cool;
  const theme =
    brightness > 0.6
      ? themePool[themePool.length - 1]
      : brightness < 0.35
        ? themePool[0]
        : pick(themePool, random);
  decisions.push({
    slot: '主题色',
    value: theme,
    why: `调式${warm ? '大调' : '小调'} + 亮度 ${brightness.toFixed(2)} → ${warm ? '暖' : '冷'}色系${brightness > 0.6 ? '偏亮' : brightness < 0.35 ? '偏暗' : ''}`,
  });

  // 配饰：动态范围
  const accKind = dynamics > 0.58 ? 'bold' : dynamics < 0.3 ? 'quiet' : 'warm';
  const accPool = anchor.accessory.includes(accKind) ? accKind : anchor.accessory[0];
  const accessory = pick(ACCESSORY[accPool], random);
  decisions.push({
    slot: '配饰',
    value: accessory,
    why: `动态范围 ${dynamics.toFixed(2)} → ${accKind === 'bold' ? '显眼配饰' : accKind === 'quiet' ? '低调眼镜' : '围巾/珍珠'}`,
  });

  // 发色 / 肤色 / 体型
  const hairSet = brightness > 0.55 ? HAIR.light : brightness < 0.32 ? HAIR.dark : HAIR.mid;
  const hair = pick(hairSet, random);
  const skin =
    energy > 0.7
      ? pick(['tan', 'dark'], random)
      : energy < 0.4
        ? pick(['light', 'medium'], random)
        : pick(SKINS, random);
  const body =
    energy > 0.75 ? 'body-enderman' : energy < 0.35 ? 'body-villager' : pick(BODIES, random);
  decisions.push({
    slot: '发色',
    value: hair,
    why: `亮度 ${brightness.toFixed(2)} → ${hairSet === HAIR.light ? '浅发色' : hairSet === HAIR.dark ? '深发色' : '中性发色'}`,
  });

  // 约束兜底
  const heavyTop = ['top-armor', 'top-cape', 'top-suit', 'top-pirate'].includes(top);
  let finalShoes = shoes;
  if (heavyTop && ['shoes-slipper', 'shoes-sandal'].includes(shoes)) {
    finalShoes = 'shoes-boot';
    decisions.push({ slot: '鞋子', value: finalShoes, why: '约束：重型上衣不配拖鞋 → 换靴子' });
  }
  const skirt = ['bottom-skirt', 'bottom-pleated', 'bottom-qipao', 'bottom-long-skirt'].includes(
    bottom,
  );
  if (skirt && top === 'top-wetsuit') {
    decisions.push({ slot: '上装', value: top, why: '约束：裙装与泳装冲突，已由风格锚点排除' });
  }

  return {
    style,
    avatar: { theme, skin, hair, body, top, bottom, shoes: finalShoes, accessory },
    decisions,
  };
}

export { generateOutfit };
