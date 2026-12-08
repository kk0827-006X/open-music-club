import { useState } from 'react';
import { Icon, IconButton } from '../../shared/react/ui.tsx';
import {
  deliveryCountdown,
  formatDateTime,
  scheduleBounds,
  statusText,
  type LetterInput,
  type PostLetter,
} from '../../services/post-office.ts';
import { formatFileSize, stationeryClass } from './helpers.ts';
import { LetterTrackCard, PostmarkBadges, StampBadge } from './LetterParts.tsx';
import { ThreadView } from './ThreadView.tsx';

export function LetterDetail({
  letter,
  thread,
  status,
  busy,
  onBack,
  onPlay,
  onEnqueue,
  onReply,
  onOpenThread,
  onCloseThread,
  onSelectThreadLetter,
  onPlayThread,
  onEditDraft,
  onUpdateLetter,
  onRequestDelete,
}: {
  letter: PostLetter | null;
  thread: PostLetter[] | null;
  status: { text: string; error: boolean };
  busy: boolean;
  onBack: () => void;
  onPlay: (letter: PostLetter) => void;
  onEnqueue: (letter: PostLetter) => void;
  onReply: (letter: PostLetter) => void;
  onOpenThread: (rootId: number) => void;
  onCloseThread: () => void;
  onSelectThreadLetter: (letter: PostLetter) => void;
  onPlayThread: (letters: PostLetter[]) => void;
  onEditDraft: (letter: PostLetter) => void;
  onUpdateLetter: (id: number, changes: LetterInput, failureText: string) => void;
  onRequestDelete: (letter: PostLetter) => void;
}) {
  const [rescheduleAt, setRescheduleAt] = useState('');

  if (!letter) {
    return (
      <div className="post-detail-empty">
        <Icon name="comment" />
        <h3>选择一封信</h3>
        <p>在左侧列表点开一封信，阅读短笺、播放随信歌曲或回一封信。</p>
      </div>
    );
  }

  if (thread) {
    return (
      <ThreadView
        rootId={letter.rootId}
        thread={thread}
        status={status}
        onClose={onCloseThread}
        onSelectLetter={onSelectThreadLetter}
        onPlay={onPlay}
        onPlayAll={onPlayThread}
      />
    );
  }

  const bounds = letter.permissions.reschedule ? scheduleBounds() : null;

  return (
    <article className={`post-detail-letter ${stationeryClass(letter)}`}>
      <header className="post-detail-head">
        <IconButton
          icon="left"
          className="user-back post-back-button"
          data-detail-back
          onClick={onBack}
        >
          <span>返回列表</span>
        </IconButton>
        <span className="post-letter-status" data-status={letter.status}>
          {statusText(letter.status)}
        </span>
        <time>
          {letter.deliverAt ? `送达 ${formatDateTime(letter.deliverAt)}` : '尚未安排送达'}
        </time>
      </header>

      <div className="post-detail-meta">
        <p>
          NO.{String(letter.id).padStart(4, '0')} ·{' '}
          {letter.direction === 'out'
            ? `寄给 ${letter.recipient.nickname}`
            : `来自 ${letter.sender.nickname}`}
        </p>
        <p>
          {formatDateTime(letter.createdAt)} 写好
          {letter.readAt ? ` · ${formatDateTime(letter.readAt)} 已读` : ''}
        </p>
        {(letter.postmarks.length > 0 || letter.stamp) && (
          <p className="post-detail-postmarks">
            <PostmarkBadges postmarks={letter.postmarks} />
            <StampBadge stamp={letter.stamp} />
          </p>
        )}
      </div>

      {letter.removedByAdmin && (
        <p className="post-detail-banner is-danger">这封信已被管理员移除，收件人不再能看到它。</p>
      )}
      {letter.sender.anonymous && (
        <p className="post-detail-banner">
          {letter.direction === 'in'
            ? `这是一封匿名信，寄件人笔名：${letter.sender.nickname}。`
            : '你以匿名笔名寄出了这封信。'}
        </p>
      )}

      <div className="post-detail-body">
        <LetterTrackCard track={letter.track} />
        <p className="post-letter-note">{letter.note || '（这封信没有短笺）'}</p>
        {(letter.attachments ?? []).length > 0 && (
          <div className="post-detail-attachments">
            {(letter.attachments ?? []).map((item) =>
              item.kind === 'image' ? (
                <a
                  key={item.id}
                  className="post-detail-image"
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <img src={item.url} alt={item.name} />
                  <small>{item.name}</small>
                </a>
              ) : (
                <a key={item.id} className="post-detail-file" href={item.url} download={item.name}>
                  <span className="post-detail-file-icon" aria-hidden="true">
                    ▤
                  </span>
                  <span className="post-detail-file-copy">
                    <strong>{item.name}</strong>
                    <small>{formatFileSize(item.size)}</small>
                  </span>
                </a>
              ),
            )}
          </div>
        )}
      </div>

      {letter.status === 'scheduled' && (
        <p className="post-detail-countdown">{deliveryCountdown(letter.deliverAt)}</p>
      )}
      {(letter.published.onWall || letter.published.senderOk || letter.published.recipientOk) && (
        <p className="post-detail-banner">
          {letter.published.onWall
            ? '双方都已同意，这封信正在明信片墙展出。'
            : '已有一方同意上墙，还需另一方同意才展示。'}
        </p>
      )}

      <footer className="post-detail-foot">
        <div className="post-detail-actions">
          {letter.track && (
            <>
              <IconButton
                icon="playerPlay"
                filled
                className="post-primary-button"
                data-detail-play={letter.id}
                disabled={!letter.track.playable}
                onClick={() => onPlay(letter)}
              >
                <span>播放这首歌</span>
              </IconButton>
              <IconButton
                icon="plus"
                className="post-ghost-button"
                data-detail-enqueue={letter.id}
                disabled={!letter.track.playable}
                onClick={() => onEnqueue(letter)}
              >
                <span>加入队列</span>
              </IconButton>
            </>
          )}
          {letter.permissions.reply && (
            <button
              type="button"
              className="post-ghost-button"
              data-detail-reply={letter.id}
              onClick={() => onReply(letter)}
            >
              回一封信
            </button>
          )}
          {(letter.threadLength > 1 || letter.parentId) && (
            <button
              type="button"
              className="post-ghost-button"
              data-detail-thread={letter.rootId}
              onClick={() => onOpenThread(letter.rootId)}
            >
              往来长卷 · {letter.threadLength} 封
            </button>
          )}
        </div>

        <div className="post-detail-manage">
          {letter.permissions.edit && (
            <button
              type="button"
              className="post-ghost-button"
              data-detail-edit
              disabled={busy}
              onClick={() => onEditDraft(letter)}
            >
              继续编辑草稿
            </button>
          )}
          {letter.permissions.withdraw && (
            <button
              type="button"
              className="post-ghost-button"
              data-detail-withdraw
              disabled={busy}
              onClick={() => onUpdateLetter(letter.id, { withdraw: true }, '撤回失败')}
            >
              撤回为草稿
            </button>
          )}
          {letter.permissions.reschedule && bounds && (
            <span className="post-reschedule">
              <input
                type="datetime-local"
                data-detail-deliver
                min={bounds.min}
                max={bounds.max}
                aria-label="新的送达时间"
                value={rescheduleAt}
                disabled={busy}
                onChange={(event) => setRescheduleAt(event.target.value)}
              />
              <button
                type="button"
                className="post-ghost-button"
                data-detail-reschedule
                disabled={busy}
                onClick={() => {
                  const value = rescheduleAt ? new Date(rescheduleAt).getTime() : NaN;
                  if (Number.isFinite(value))
                    onUpdateLetter(letter.id, { deliverAt: value }, '改期失败');
                }}
              >
                改期
              </button>
            </span>
          )}
          {letter.permissions.publishSender && (
            <button
              type="button"
              className="post-ghost-button"
              data-detail-publish-sender
              aria-pressed={letter.published.senderOk}
              disabled={busy}
              onClick={() =>
                onUpdateLetter(
                  letter.id,
                  { pubSenderOk: !letter.published.senderOk },
                  '上墙同意更新失败',
                )
              }
            >
              {letter.published.senderOk ? '撤回我的上墙同意' : '我同意上墙'}
            </button>
          )}
          {letter.permissions.publishRecipient && (
            <button
              type="button"
              className="post-ghost-button"
              data-detail-publish-recipient
              aria-pressed={letter.published.recipientOk}
              disabled={busy}
              onClick={() =>
                onUpdateLetter(
                  letter.id,
                  { pubRecipientOk: !letter.published.recipientOk },
                  '上墙同意更新失败',
                )
              }
            >
              {letter.published.recipientOk ? '撤回我的上墙同意' : '我同意上墙'}
            </button>
          )}
          {letter.permissions.delete && (
            <button
              type="button"
              className="post-danger-button"
              data-detail-delete={letter.id}
              disabled={busy}
              onClick={() => onRequestDelete(letter)}
            >
              {letter.status === 'draft' ? '删除草稿' : '移入回收站'}
            </button>
          )}
        </div>

        {status.text && (
          <p
            className="post-detail-status"
            data-detail-status
            data-error={status.error}
            role="status"
          >
            {status.text}
          </p>
        )}
      </footer>
    </article>
  );
}
