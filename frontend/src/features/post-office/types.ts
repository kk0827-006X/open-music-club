import type { SearchItem } from '../../shared/music.ts';
import type { PostAttachment, PostLetter, PostOfficeClient } from '../../services/post-office.ts';
import type { createPersonalLibraryClient } from '../../services/music/personal-library.ts';

export type PostSection = 'inbox' | 'gallery' | 'penpals' | 'trash';
export type MailboxDirection = 'in' | 'out';

export const POST_SECTIONS: { id: PostSection; label: string; english: string }[] = [
  { id: 'inbox', label: '信箱', english: 'MAILBOX' },
  { id: 'gallery', label: '明信片', english: 'POSTCARDS' },
  { id: 'penpals', label: '笔友档案', english: 'PEN PALS' },
  { id: 'trash', label: '回收站', english: 'TRASH' },
];

export interface ComposeInitial {
  recipientId?: number;
  parentId?: number;
  draftId?: number;
  deliverAt?: number | null;
  trackKey?: string | null;
  trackTitle?: string | null;
  trackArtist?: string | null;
  note?: string;
  attachments?: PostAttachment[];
  recipientName?: string;
}

export interface PostOfficePageHandle {
  readonly hasOpenDialog: boolean;
  selectSection: (section: PostSection) => void;
}

export interface PostOfficePageProps {
  active: boolean;
  section: PostSection;
  onSectionChange: (section: PostSection) => void;
  onUnreadChange?: (unread: number) => void;
  role?: 'user' | 'admin';
  play: (song: SearchItem) => Promise<void> | void;
  enqueue: (song: SearchItem) => void;
  openFriends?: () => void;
  client?: PostOfficeClient;
  personalLibrary?: Pick<ReturnType<typeof createPersonalLibraryClient>, 'profile'> | null;
}

export type ConfirmDialogState =
  | { kind: 'delete-letter'; letter: PostLetter }
  | { kind: 'purge-trash'; letter: PostLetter }
  | null;
