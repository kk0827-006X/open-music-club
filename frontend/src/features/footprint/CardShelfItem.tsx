import type { MemoryCard } from '../../services/music/footprint.ts';
import { CardArtwork } from './CardArtwork.tsx';
import { formatDate } from './format.ts';

type Props = {
  card: MemoryCard;
  offset: number;
  published: boolean;
  onOpen(trigger: HTMLButtonElement): void;
};

export function CardShelfItem({ card, offset, published, onOpen }: Props) {
  return (
    <article className="fp-card-chip">
      <button
        type="button"
        data-fp-open-card={card.id}
        aria-haspopup="dialog"
        onClick={(event) => onOpen(event.currentTarget)}
      >
        <span className="fp-card-mini">
          <CardArtwork card={card} offset={offset} />
        </span>
        <strong>{card.title}</strong>
        <small>
          {formatDate(card.createdAt, offset)} · {card.data.trackCount} 段
          {published ? ' · 已分享' : ''}
        </small>
      </button>
    </article>
  );
}
