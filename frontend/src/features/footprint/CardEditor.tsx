import { useEffect, useRef } from 'react';
import { Modal } from '../../shared/react/ui.tsx';
import type { CardStyle, MemoryCard } from '../../services/music/footprint.ts';
import { CardArtwork } from './CardArtwork.tsx';
import { CardStylePicker } from './CardStylePicker.tsx';
import { formatDate, formatDuration } from './format.ts';

type Props = {
  open: boolean;
  draft: MemoryCard | null;
  preview: MemoryCard | null;
  title: string;
  setTitle(value: string): void;
  style: CardStyle;
  onStyle(style: CardStyle): void;
  onSave(): void;
  onClose(): void;
  onAfterClose(): void;
  offset: number;
  busy: boolean;
  disabled: boolean;
  notice: { text: string; error: boolean };
};

export function CardEditor({
  open,
  draft,
  preview,
  title,
  setTitle,
  style,
  onStyle,
  onSave,
  onClose,
  onAfterClose,
  offset,
  busy,
  disabled,
  notice,
}: Props) {
  const savedArtwork = useRef<HTMLDivElement>(null);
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
      onAfterClose={onAfterClose}
    >
      {preview ? (
        <div className="fp-saved-card-art" ref={savedArtwork} tabIndex={-1}>
          <CardArtwork card={preview} offset={offset} />
        </div>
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
