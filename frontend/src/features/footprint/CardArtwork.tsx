import { serializeCardArtwork } from './card-export.ts';
import { ReflectiveCard } from '../../shared/react/react-bits/ReflectiveCard.tsx';
import { forwardRef, useId } from 'react';
import type { MemoryCard } from '../../services/music/footprint.ts';
import { formatDate } from './format.ts';
import { CardBackdrop } from './CardBackdrop.tsx';
import { cardDuration, cardLayout, cardPalette } from './card-design.ts';

const clip = (value: string, size: number) => {
  const characters = Array.from(value);
  return characters.length > size ? `${characters.slice(0, size).join('')}…` : value;
};

// 完整卡面由同一 SVG 用于网页和下载，渐变按组件实例隔离。
export const CardArtwork = forwardRef<
  SVGSVGElement,
  { card: Pick<MemoryCard, 'title' | 'data'>; offset: number }
>(function CardArtwork({ card, offset }, ref) {
  const uid = `fp-card-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const data = card.data;
  const {
    tracks,
    notes,
    step,
    noteSize,
    height,
    titleLines,
    titleSize,
    artistSize,
    badgeRadius,
    listTop,
  } = cardLayout(card);
  const notesTop = listTop + tracks.length * step;
  const footer = height - 124;
  const titleBaseline = footer - 46;
  const artwork = (
    <svg
      ref={ref}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 480 ${height}`}
      width="480"
      height={height}
      role="img"
      aria-label={`${card.title}，音乐足迹回忆卡片`}
      className="fp-card-art"
      data-card-palette={cardPalette(card, offset)}
      fontFamily="Helvetica, Arial, sans-serif"
    >
      <CardBackdrop uid={uid} height={height} />
      <rect
        x="6"
        y="6"
        width="468"
        height={height - 12}
        rx="18"
        fill="none"
        stroke="var(--fp-card-white)"
        strokeOpacity=".7"
        strokeWidth="1.5"
      />
      <g fill="var(--fp-card-accent)" opacity=".26" aria-hidden="true">
        {[7, 13, 21, 9, 16, 24, 11, 18, 8, 14, 22, 9].map((barHeight, index) => (
          <rect
            key={index}
            x={328 + index * 9}
            y={titleBaseline - 66 - barHeight}
            width="3.4"
            height={barHeight}
            rx="1.7"
            opacity={0.55 + (index % 3) * 0.2}
          />
        ))}
      </g>
      <circle cx="46" cy="60" r="3.2" fill="var(--fp-card-accent)" opacity=".85" />
      <text
        x="58"
        y="64"
        fill="var(--fp-card-accent)"
        fontSize="9.5"
        letterSpacing="4.2"
        fontWeight="600"
      >
        MUSIC FOOTPRINT
      </text>
      <text x="436" y="64" textAnchor="end" fill="var(--fp-card-muted)" fontSize="10.5">
        {formatDate(data.period.from, offset)} — {formatDate(data.period.to, offset)}
      </text>
      <text
        x="44"
        y="96"
        fill="var(--fp-card-muted)"
        fontSize="9.5"
        letterSpacing="2.4"
        fontWeight="600"
      >
        精选曲目 / SELECTED TRACKS
      </text>
      {tracks.map((track, index) => {
        const y = listTop + index * step;
        return (
          <g key={index}>
            <circle
              cx="56"
              cy={y - 4}
              r={badgeRadius}
              fill="var(--fp-card-chip)"
              stroke="var(--fp-card-accent)"
              strokeOpacity=".22"
            />
            <text
              x="56"
              y={y}
              textAnchor="middle"
              fill="var(--fp-card-accent)"
              fontSize={badgeRadius - 1.5}
              fontWeight="600"
            >
              {String(index + 1).padStart(2, '0')}
            </text>
            <text x="80" y={y} fill="var(--fp-card-ink)" fontSize={titleSize} fontWeight="550">
              {clip(track.title, Math.floor(344 / titleSize))}
            </text>
            <text x="80" y={y + titleSize + 3} fill="var(--fp-card-muted)" fontSize={artistSize}>
              {clip(track.artist, 26)}
            </text>
          </g>
        );
      })}
      {notes.map((note, index) => {
        const y = notesTop + 8 + noteSize + index * (noteSize + 20);
        return (
          <g key={index}>
            <rect
              x="44"
              y={y - noteSize}
              width="3"
              height={noteSize + 8}
              rx="1.5"
              fill="var(--fp-card-accent)"
              opacity=".42"
            />
            <text
              x="58"
              y={y}
              fill="var(--fp-card-muted)"
              fontSize={noteSize}
              fontStyle="italic"
              fontFamily="Georgia, 'Songti SC', serif"
            >
              「{clip(note.content, Math.min(26, Math.floor(378 / noteSize) - 3))}」
            </text>
          </g>
        );
      })}
      {titleLines.map((line, index) => (
        <text
          key={index}
          x="44"
          y={titleBaseline - (titleLines.length - 1 - index) * 34}
          fill="var(--fp-card-ink)"
          fontSize="28"
          fontWeight="700"
        >
          {line}
        </text>
      ))}
      <text x="44" y={titleBaseline + 27} fill="var(--fp-card-muted)" fontSize="14">
        {data.trackCount} 段播放记录 · {cardDuration(data.totalDurationMs)}
      </text>
      <line
        x1="44"
        y1={footer}
        x2="436"
        y2={footer}
        stroke="var(--fp-card-accent)"
        strokeOpacity=".26"
      />
      {data.highlight && (
        <>
          <text x="44" y={footer + 28} fill="var(--fp-card-muted)" fontSize="11">
            听得最多 · {data.highlight.plays} 次
          </text>
          <text x="44" y={footer + 54} fill="var(--fp-card-ink)" fontSize="17" fontWeight="650">
            {clip(data.highlight.title, 14)}
          </text>
        </>
      )}
      <text
        x="436"
        y={footer + 79}
        textAnchor="end"
        fill="var(--fp-card-muted)"
        fontSize="9"
        letterSpacing="2.2"
      >
        OPEN MUSIC CLUB
      </text>
    </svg>
  );
  return <ReflectiveCard>{artwork}</ReflectiveCard>;
});

// 只序列化本组件产生的 SVG，并将站点主题令牌固化到可离线打开的文件。
export function downloadCardArtwork(svg: SVGSVGElement, title: string) {
  const xml = serializeCardArtwork(svg);
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = `${title.replace(/[\\/:*?"<>|]/g, '_') || '音乐足迹'}.svg`;
    link.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}
