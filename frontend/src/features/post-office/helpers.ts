import type { PostLetter } from '../../services/post-office.ts';

export function formatFileSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function stationeryClass(letter: Pick<PostLetter, 'stationery'>): string {
  return letter.stationery?.className || 'stationery-plain';
}

export function peerLabel(letter: PostLetter): string {
  if (letter.direction === 'out') return `寄给 ${letter.recipient.nickname}`;
  if (letter.sender.anonymous) return `匿名来信 · ${letter.sender.nickname}`;
  return `来自 ${letter.sender.nickname}`;
}

export function previewText(letter: PostLetter): string {
  const note = letter.note.trim();
  if (!note) return letter.track ? '只寄来一首歌，没有写短笺。' : '这封信还没有写内容。';
  return note.length > 64 ? `${note.slice(0, 64)}…` : note;
}
