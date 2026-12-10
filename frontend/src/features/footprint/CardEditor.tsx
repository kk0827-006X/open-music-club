import type { Ref } from 'react';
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
  onDownload(card: MemoryCard): void;
  onShare(card: MemoryCard): void;
  onDelete(id: number): void;
  onClose(): void;
  onAfterClose(): void;
  offset: number;
  published: number[];
  busy: boolean;
  disabled: boolean;
  svgRef: Ref<SVGSVGElement>;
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
  onDownload,
  onShare,
  onDelete,
  onClose,
  onAfterClose,
  offset,
  published,
  busy,
  disabled,
  svgRef,
  notice,
}: Props) {
  const cardView = draft ?? preview;
  return (
    <Modal
      open={open}
      className="fp-dialog fp-card-dialog"
      data-fp-card-dialog
      aria-labelledby="fp-card-dialog-title"
      closeButton={{ label: '关闭回忆卡片' }}
      busy={busy}
      onClose={onClose}
      onAfterClose={onAfterClose}
    >
      <h3 id="fp-card-dialog-title">{preview ? preview.title : '预览回忆卡片'}</h3>
      <div className="fp-studio-side">
        <label className="fp-field">
          <span>卡片标题</span>
          <input
            maxLength={60}
            data-fp-title
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={busy || !draft}
          />
        </label>
        <CardStylePicker value={style} disabled={disabled} onChange={onStyle} />
        <div className="fp-studio-actions">
          {draft && (
            <button type="button" data-fp-save-card disabled={disabled} onClick={onSave}>
              保存回忆卡片
            </button>
          )}
          {preview && (
            <>
              <button
                type="button"
                className="fp-ghost"
                data-fp-download
                onClick={() => onDownload(preview)}
              >
                下载卡片
              </button>
              {!published.includes(preview.id) && (
                <button
                  type="button"
                  className="fp-ghost"
                  data-fp-share
                  disabled={disabled}
                  onClick={() => onShare(preview)}
                >
                  分享到广场
                </button>
              )}
              <button
                type="button"
                className="fp-danger"
                data-fp-delete-card
                disabled={disabled}
                onClick={() => onDelete(preview.id)}
              >
                删除卡片
              </button>
            </>
          )}
        </div>
        {cardView && (
          <>
            <div className="fp-card-preview">
              <CardArtwork ref={svgRef} card={cardView} offset={offset} />
            </div>
            <dl className="fp-card-meta">
              <div>
                <dt>覆盖时段</dt>
                <dd>
                  {formatDate(cardView.data.period.from, offset)} —{' '}
                  {formatDate(cardView.data.period.to, offset)}
                </dd>
              </div>
              <div>
                <dt>记录数</dt>
                <dd>
                  {cardView.data.trackCount} 段 · {formatDuration(cardView.data.totalDurationMs)}
                </dd>
              </div>
              {cardView.data.highlight && (
                <div>
                  <dt>听得最多</dt>
                  <dd>
                    {cardView.data.highlight.title} × {cardView.data.highlight.plays}
                  </dd>
                </div>
              )}
              {published.includes(cardView.id) && (
                <div>
                  <dt>状态</dt>
                  <dd>已分享到广场</dd>
                </div>
              )}
            </dl>
          </>
        )}
        {notice.error && <p role="alert">{notice.text}</p>}
      </div>
    </Modal>
  );
}
