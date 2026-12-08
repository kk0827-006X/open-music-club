import type { CSSProperties } from 'react';
import { IconButton } from '../../shared/react/ui.tsx';
import { formatDateTime, type PostLetter } from '../../services/post-office.ts';

export function ThreadView({
  rootId,
  thread,
  status,
  onClose,
  onSelectLetter,
  onPlay,
  onPlayAll,
}: {
  rootId: number;
  thread: PostLetter[];
  status: { text: string; error: boolean };
  onClose: () => void;
  onSelectLetter: (letter: PostLetter) => void;
  onPlay: (letter: PostLetter) => void;
  onPlayAll: (letters: PostLetter[]) => void;
}) {
  const depth = new Map<number, number>();
  for (const item of thread) {
    depth.set(
      item.id,
      item.parentId && depth.has(item.parentId) ? (depth.get(item.parentId) ?? 0) + 1 : 0,
    );
  }
  return (
    <article className="post-detail-letter post-thread">
      <header className="post-detail-head">
        <IconButton
          icon="left"
          className="user-back post-back-button"
          data-thread-back
          onClick={onClose}
        >
          <span>返回信件</span>
        </IconButton>
        <strong>往来长卷</strong>
        <time>{thread.length} 封</time>
      </header>
      <div className="post-thread-actions">
        <IconButton
          icon="playerPlay"
          filled
          className="post-primary-button"
          data-thread-play-all={rootId}
          onClick={() => onPlayAll(thread)}
        >
          <span>整卷连听</span>
        </IconButton>
        <small>按时间顺序逐封解析，自动跳过不可播放的歌曲。</small>
      </div>
      <ol className="post-thread-list">
        {thread.map((item) => (
          <li key={item.id} style={{ '--thread-depth': depth.get(item.id) ?? 0 } as CSSProperties}>
            <button
              type="button"
              className="post-thread-letter"
              data-thread-letter={item.id}
              onClick={() => onSelectLetter(item)}
            >
              <header>
                <span>NO.{String(item.id).padStart(4, '0')}</span>
                <time>{formatDateTime(item.deliverAt ?? item.createdAt)}</time>
              </header>
              <p>{item.note || '（无短笺）'}</p>
              <small>
                {item.direction === 'out'
                  ? '我寄出'
                  : item.sender.anonymous
                    ? `匿名 · ${item.sender.nickname}`
                    : `来自 ${item.sender.nickname}`}
                {item.track ? ` · ${item.track.title}` : ''}
              </small>
            </button>
            {item.track && (
              <button
                type="button"
                className="post-ghost-button"
                data-detail-play={item.id}
                disabled={!item.track.playable}
                onClick={() => onPlay(item)}
              >
                播放
              </button>
            )}
          </li>
        ))}
      </ol>
      {status.text && (
        <p
          className="post-detail-status"
          data-thread-status
          data-error={status.error}
          role="status"
        >
          {status.text}
        </p>
      )}
    </article>
  );
}
