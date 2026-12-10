import type { MemoryCard } from '../../services/music/footprint.ts';
import { formatClock } from './format.ts';

type CardData = Pick<MemoryCard, 'title' | 'data'>;

// 沿用来源设计的时段配色；按本站偏移读取时间，不受浏览器时区影响。
export function cardPalette(card: CardData, offset: number) {
  if (card.data.style && card.data.style !== 'auto') return card.data.style;
  const hours = card.data.tracks
    .map((track) => formatClock(track.playedAt, offset))
    .filter((clock) => clock !== '—')
    .map((clock) => Number(clock.slice(0, 2)));
  if (!hours.length) return 'amber';
  const average = hours.reduce((sum, hour) => sum + hour, 0) / hours.length;
  if (average >= 21 || average < 5) return 'sky';
  if (average < 10) return 'mint';
  if (average < 14) return 'butter';
  if (average < 17) return 'peach';
  return 'lilac';
}

// 标题最多两行，每行按字符截取，避免拆开代理对。
export function cardTitleLines(title: string) {
  const characters = Array.from(title.trim() || '我的听歌回忆');
  const first = characters.slice(0, 14).join('');
  if (characters.length <= 14) return [first];
  const truncated = characters.length > 28;
  return [first, characters.slice(14, truncated ? 27 : 28).join('') + (truncated ? '…' : '')];
}

export function cardLayout(card: CardData) {
  const notes = card.data.notes.slice(0, 2);
  const tracks = card.data.tracks.slice(0, notes.length ? 5 : 6);
  const dense = tracks.length > 4;
  return {
    tracks,
    notes,
    step: dense ? 48 : 56,
    noteSize: dense ? 12.5 : 14,
    height: 730,
    titleLines: cardTitleLines(card.title),
    titleSize: dense ? 14.5 : tracks.length > 2 ? 16.5 : 19,
    artistSize: dense ? 11.5 : tracks.length > 2 ? 12.5 : 13.5,
    badgeRadius: dense ? 11 : tracks.length > 2 ? 12 : 14,
    listTop: 125,
  };
}

export function cardDuration(ms: number) {
  const minutes = Math.max(1, Math.round((Number(ms) || 0) / 60000));
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
}
