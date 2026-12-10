import { useId } from 'react';
import { ReflectiveCard } from '../../shared/react/react-bits/ReflectiveCard.tsx';
import type { FootprintPostCard } from '../../services/music/footprint.ts';
import { CardBackdrop } from './CardBackdrop.tsx';
import { cardDuration, cardTitleLines } from './card-design.ts';
import { formatDate } from './format.ts';

const clip = (text: string, limit: number) =>
  Array.from(text).length > limit ? `${Array.from(text).slice(0, limit).join('')}…` : text;

// 分享摘要专用缩略图，复用卡片背景，不携带或请求私人随笔。
export function PostCardArtwork({ card, offset }: { card: FootprintPostCard; offset: number }) {
  const uid = `post-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const titleLines = cardTitleLines(card.title);
  const artwork = (
    <svg
      className="fp-card-art fp-post-art"
      data-card-palette={card.style}
      viewBox="0 0 360 548"
      role="img"
      aria-label={`${card.title}，回忆卡片缩略图`}
      fontFamily="Helvetica, Arial, sans-serif"
    >
      <CardBackdrop uid={uid} width={360} height={548} />
      <rect
        x="5"
        y="5"
        width="350"
        height="538"
        rx="18"
        fill="none"
        stroke="var(--fp-card-white)"
        strokeOpacity=".7"
        strokeWidth="1.4"
      />
      <circle cx="30" cy="46" r="2.8" fill="var(--fp-card-accent)" />
      <text
        x="40"
        y="49.5"
        fill="var(--fp-card-accent)"
        fontSize="8.5"
        letterSpacing="3.4"
        fontWeight="600"
      >
        MUSIC FOOTPRINT
      </text>
      <text x="336" y="66" textAnchor="end" fill="var(--fp-card-muted)" fontSize="9">
        {formatDate(card.period.from, offset)} — {formatDate(card.period.to, offset)}
      </text>
      <text x="24" y="96" fill="var(--fp-card-muted)" fontSize="9" letterSpacing="1.8">
        精选曲目 / SELECTED TRACKS
      </text>
      {card.tracks.slice(0, 2).map((track, index) => (
        <g key={index}>
          <text x="24" y={127 + index * 51} fill="var(--fp-card-accent)" fontSize="11">
            {String(index + 1).padStart(2, '0')}
          </text>
          <text
            x="45"
            y={127 + index * 51}
            fill="var(--fp-card-ink)"
            fontSize="15"
            fontWeight="550"
          >
            {clip(track.title, 18)}
          </text>
          <text x="45" y={145 + index * 51} fill="var(--fp-card-muted)" fontSize="11">
            {clip(track.artist, 24)}
          </text>
        </g>
      ))}
      {titleLines.map((line, index) => (
        <text
          key={index}
          x="24"
          y={408 - (titleLines.length - 1 - index) * 27}
          fill="var(--fp-card-ink)"
          fontSize="22"
          fontWeight="700"
        >
          {line}
        </text>
      ))}
      <text x="24" y="429" fill="var(--fp-card-muted)" fontSize="10.5">
        {card.trackCount} 段播放记录 · {cardDuration(card.totalDurationMs)}
      </text>
      <line x1="24" y1="451" x2="336" y2="451" stroke="var(--fp-card-accent)" strokeOpacity=".26" />
      {card.highlight && (
        <>
          <text x="24" y="474" fill="var(--fp-card-muted)" fontSize="9">
            听得最多 · {card.highlight.plays} 次
          </text>
          <text x="24" y="493" fill="var(--fp-card-ink)" fontSize="13" fontWeight="650">
            {clip(card.highlight.title, 14)}
          </text>
        </>
      )}
      <text
        x="336"
        y="516"
        textAnchor="end"
        fill="var(--fp-card-muted)"
        fontSize="8.5"
        letterSpacing="2"
      >
        OPEN MUSIC CLUB
      </text>
    </svg>
  );
  return <ReflectiveCard>{artwork}</ReflectiveCard>;
}
