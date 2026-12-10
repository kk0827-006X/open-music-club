import { useRef } from 'react';
import type { MemoryCard } from '../../services/music/footprint.ts';
import { CardArtwork, downloadCardArtwork } from './CardArtwork.tsx';
import { formatDate } from './format.ts';

type Props = {
  card: MemoryCard;
  offset: number;
  published: boolean;
  disabled: boolean;
  onOpen(trigger: HTMLButtonElement): void;
  onShare(): void;
  onDelete(): void;
  onDownloadError(): void;
};

export function CardShelfItem({
  card,
  offset,
  published,
  disabled,
  onOpen,
  onShare,
  onDelete,
  onDownloadError,
}: Props) {
  const artwork = useRef<SVGSVGElement>(null);
  return (
    <article className="fp-card-chip">
      <button
        type="button"
        data-fp-open-card={card.id}
        aria-haspopup="dialog"
        onClick={(event) => onOpen(event.currentTarget)}
      >
        <span className="fp-card-mini">
          <CardArtwork ref={artwork} card={card} offset={offset} />
        </span>
        <strong>{card.title}</strong>
        <small>
          {formatDate(card.createdAt, offset)} · {card.data.trackCount} 段
          {published ? ' · 已分享' : ''}
        </small>
      </button>
      <div className="fp-studio-actions">
        <button
          type="button"
          className="fp-ghost"
          data-fp-download
          onClick={() => {
            try {
              if (artwork.current) downloadCardArtwork(artwork.current, card.title);
            } catch {
              onDownloadError();
            }
          }}
        >
          下载卡片
        </button>
        {!published && (
          <button
            type="button"
            className="fp-ghost"
            data-fp-share
            disabled={disabled}
            onClick={onShare}
          >
            分享到广场
          </button>
        )}
        <button
          type="button"
          className="fp-danger"
          data-fp-delete-card
          disabled={disabled}
          onClick={onDelete}
        >
          删除卡片
        </button>
      </div>
    </article>
  );
}
