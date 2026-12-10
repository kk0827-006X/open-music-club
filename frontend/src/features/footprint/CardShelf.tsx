import type { MemoryCard } from '../../services/music/footprint.ts';
import {
  AccordionGallery,
  type AccordionGalleryItem,
} from '../../shared/react/react-bits/AccordionGallery.tsx';
import { CardArtwork } from './CardArtwork.tsx';
import { formatDate } from './format.ts';

const panelsPerGallery = 5;

type Props = {
  cards: MemoryCard[];
  offset: number;
  published: number[];
  onOpen(card: MemoryCard, trigger: HTMLButtonElement): void;
};

export function CardShelf({ cards, offset, published, onOpen }: Props) {
  const items: AccordionGalleryItem[] = cards.map((card) => ({
    id: card.id,
    buttonData: { 'data-fp-open-card': card.id },
    label: card.title,
    description: `${formatDate(card.createdAt, offset)} · ${card.data.trackCount} 段${
      published.includes(card.id) ? ' · 已分享' : ''
    }`,
    artwork: <CardArtwork card={card} offset={offset} />,
  }));

  return (
    <div className="fp-card-shelf">
      {Array.from({ length: Math.ceil(items.length / panelsPerGallery) }, (_, index) => (
        <AccordionGallery
          key={index}
          items={items.slice(index * panelsPerGallery, (index + 1) * panelsPerGallery)}
          onOpen={(id, trigger) => {
            const card = cards.find((item) => item.id === id);
            if (card) onOpen(card, trigger);
          }}
        />
      ))}
    </div>
  );
}
