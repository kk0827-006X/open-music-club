const palette = ['#9a765c', '#747f7b', '#a16b70', '#597b8d', '#82728d', '#8a8561'];

export function shelfColor(key: string) {
  let hash = 0;
  for (const character of key) hash = (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}
