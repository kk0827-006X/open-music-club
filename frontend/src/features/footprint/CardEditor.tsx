import { useEffect, useRef, type Ref, type RefObject } from 'react';
import { IconButton, Modal } from '../../shared/react/ui.tsx';
import type { CardStyle, MemoryCard } from '../../services/music/footprint.ts';
import { CardArtwork, downloadCardArtwork } from './CardArtwork.tsx';
import { CardStylePicker } from './CardStylePicker.tsx';
import { formatDate, formatDuration } from './format.ts';

type Props = {
  open: boolean;
  active: boolean;
  opener: RefObject<HTMLButtonElement | null>;
  draft: MemoryCard | null;
  preview: MemoryCard | null;
  title: string;
  setTitle(value: string): void;
  style: CardStyle;
  onStyle(style: CardStyle): void;
  onSave(): void;
  published: boolean;
  downloadButton: Ref<HTMLButtonElement>;
  onDownloadError(): void;
  onShare(card: MemoryCard): void;
  onDelete(id: number): void;
  onClose(): void;
  offset: number;
  busy: boolean;
  disabled: boolean;
  notice: { text: string; error: boolean };
};

export function CardEditor({
  open,
  active,
  opener,
  draft,
  preview,
  title,
  setTitle,
  style,
  onStyle,
  onSave,
  published,
  downloadButton,
  onDownloadError,
  onShare,
  onDelete,
  onClose,
  offset,
  busy,
  disabled,
  notice,
}: Props) {
  const savedArtwork = useRef<HTMLDivElement>(null);
  const artwork = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (open && preview) savedArtwork.current?.focus({ preventScroll: true });
  }, [open, preview]);
  return (
    <Modal
      open={open}
      className="fp-dialog fp-card-dialog"
      data-fp-card-dialog
      aria-label={preview?.title}
      aria-labelledby={preview ? undefined : 'fp-card-dialog-title'}
      closeButton={preview ? false : { label: '关闭回忆卡片' }}
      busy={busy}
      onClose={onClose}
      onAfterClose={() => {
        const trigger = opener.current;
        if (!active || !trigger?.isConnected) return;
        const target = trigger.disabled
          ? trigger
              .closest('[data-fp-content]')
              ?.querySelector<HTMLButtonElement>('[data-fp-open-card]')
          : trigger;
        target?.focus();
      }}
    >
      {preview ? (
        <>
          <div className="fp-saved-card-art" ref={savedArtwork} tabIndex={-1}>
            <CardArtwork ref={artwork} card={preview} offset={offset} />
          </div>
          <div className="fp-saved-card-actions" role="group" aria-label="卡片操作">
            <IconButton
              ref={downloadButton}
              icon="download"
              className="fp-icon"
              data-fp-download
              aria-label="下载卡片"
              title="下载卡片"
              disabled={busy}
              onClick={() => {
                try {
                  if (artwork.current) downloadCardArtwork(artwork.current, preview.title);
                } catch {
                  onDownloadError();
                }
              }}
            />
            {!published && (
              <IconButton
                icon="share"
                className="fp-icon"
                data-fp-share
                aria-label="分享到广场"
                title="分享到广场"
                disabled={disabled}
                onClick={() => onShare(preview)}
              />
            )}
            <IconButton
              icon="trash"
              className="fp-icon"
              data-fp-delete-card
              aria-label="删除卡片"
              title="删除卡片"
              disabled={disabled}
              onClick={() => onDelete(preview.id)}
            />
          </div>
        </>
      ) : (
        draft && (
          <>
            <h3 id="fp-card-dialog-title">预览回忆卡片</h3>
            <div className="fp-card-editor-layout">
              <div className="fp-studio-side">
                <label className="fp-field">
                  <span>卡片标题</span>
                  <input
                    maxLength={60}
                    data-fp-title
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    disabled={busy}
                  />
                </label>
                <CardStylePicker value={style} disabled={disabled} onChange={onStyle} />
                <div className="fp-studio-actions">
                  <button type="button" data-fp-save-card disabled={disabled} onClick={onSave}>
                    保存回忆卡片
                  </button>
                </div>
                <dl className="fp-card-meta">
                  <div>
                    <dt>覆盖时段</dt>
                    <dd>
                      {formatDate(draft.data.period.from, offset)} —{' '}
                      {formatDate(draft.data.period.to, offset)}
                    </dd>
                  </div>
                  <div>
                    <dt>记录数</dt>
                    <dd>
                      {draft.data.trackCount} 段 · {formatDuration(draft.data.totalDurationMs)}
                    </dd>
                  </div>
                  {draft.data.highlight && (
                    <div>
                      <dt>听得最多</dt>
                      <dd>
                        {draft.data.highlight.title} × {draft.data.highlight.plays}
                      </dd>
                    </div>
                  )}
                </dl>
                {notice.error && <p role="alert">{notice.text}</p>}
              </div>
              <div className="fp-card-preview">
                <CardArtwork card={draft} offset={offset} />
              </div>
            </div>
          </>
        )
      )}
    </Modal>
  );
}
