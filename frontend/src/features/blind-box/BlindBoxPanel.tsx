import { useId } from 'react';
import type {
  BlindBoxSummary,
  RankingEntry,
  RankingMetric,
} from '../../services/music/blind-box.ts';
import { FALLBACK_COVER, safeCoverUrl } from '../../shared/music.ts';
import { replaceBrokenCover } from '../../shared/react/image.ts';
import { Icon, IconButton } from '../../shared/react/ui.tsx';
import { TabButtons } from '../../shared/react/TabButtons.tsx';
import { formatStamp, twoDigits } from './display.ts';

export type PanelTab = 'favorites' | 'ranking';
const TABS = [
  ['favorites', '我的盲盒'],
  ['ranking', '盲盒榜单'],
] as const;
const METRICS = [
  ['favorite', '被收藏'],
  ['draw', '被抽取'],
] as const;

interface PanelProps {
  tab: PanelTab;
  metric: RankingMetric;
  favorites: BlindBoxSummary[];
  favoritesTotal: number;
  entries: RankingEntry[];
  poolTotal: number | null;
  feedback: string;
  busy: boolean;
  saving: boolean;
  onTab: (tab: PanelTab) => void;
  onMetric: (metric: RankingMetric) => void;
  onOpen: (id: number) => void;
  onUnfavorite: (id: number) => void;
  onPlay?: (entry: RankingEntry) => void;
}

function EmptyShelf({ ranking = false }: { ranking?: boolean }) {
  return (
    <div className="blind-box-empty">
      <svg
        width="142"
        height="104"
        viewBox="0 0 142 104"
        fill="none"
        stroke="currentColor"
        aria-hidden="true"
      >
        <path d="M6 86h130M17 91h108" opacity=".45" />
        {ranking ? (
          [28, 56, 84].map((x, i) => (
            <rect
              key={x}
              x={x}
              y={[49, 25, 61][i]}
              width="23"
              height={[37, 61, 25][i]}
              fill={i === 1 ? 'var(--blind-signal)' : 'var(--paper)'}
            />
          ))
        ) : (
          <>
            <g transform="rotate(-11 68 55)">
              <rect x="36" y="21" width="61" height="60" fill="var(--paper)" />
              <circle cx="66" cy="39" r="29" fill="var(--ink)" />
              {[15, 19, 23, 26].map((r) => (
                <circle key={r} cx="66" cy="39" r={r} stroke="var(--paper)" opacity=".25" />
              ))}
              <circle cx="66" cy="39" r="10" fill="var(--blind-signal)" />
            </g>
            <path d="M28 44h34l5 6h47l-8 36H36z" fill="var(--paper)" strokeWidth="1.5" />
            <path d="M60 64h21M65 69h11" />
            <path d="M111 20v17m-8-8h16" stroke="var(--blind-signal)" strokeWidth="3" />
          </>
        )}
      </svg>
      <strong>{ranking ? '榜单还没有数据。' : '还没有收藏的盲盒。'}</strong>
      <span>
        {ranking
          ? '有了抽取和收藏记录，排行就会出现在这里。'
          : '抽到喜欢的组合，整箱收藏，下次接着听。'}
      </span>
    </div>
  );
}

function FavoritesList({
  favorites,
  onOpen,
  onUnfavorite,
  busy,
  saving,
}: Pick<PanelProps, 'favorites' | 'onOpen' | 'onUnfavorite' | 'busy' | 'saving'>) {
  if (!favorites.length) {
    return <EmptyShelf />;
  }
  return (
    <ol className="blind-box-favorites">
      {favorites.map((box, index) => {
        const covers = box.covers.length ? box.covers.slice(0, 3) : [FALLBACK_COVER];
        return (
          <li key={box.id}>
            <button
              type="button"
              className="blind-box-favorite-open"
              data-blind-box-open={box.id}
              aria-label={`打开第 ${index + 1} 个收藏盲盒`}
              disabled={busy}
              onClick={() => onOpen(box.id)}
            >
              <span className="blind-box-favorite-index">{twoDigits(index + 1)}</span>
              <span className="blind-box-favorite-covers">
                {covers.map((cover, coverIndex) => (
                  <img
                    key={coverIndex}
                    src={safeCoverUrl(cover)}
                    alt=""
                    loading="lazy"
                    onError={replaceBrokenCover}
                  />
                ))}
              </span>
              <span className="blind-box-favorite-copy">
                <b>
                  {box.styleLabel} · {box.trackCount} 首
                </b>
                <small>
                  {box.titles[0] || '—'}
                  {box.trackCount > 1 ? ' 等' : ''}
                </small>
              </span>
              <time>{formatStamp(box.favoritedAt)}</time>
            </button>
            <IconButton
              icon="close"
              className="blind-box-favorite-remove"
              data-blind-box-unfavorite={box.id}
              aria-label={`取消收藏第 ${index + 1} 个盲盒`}
              disabled={busy || saving}
              onClick={() => onUnfavorite(box.id)}
            />
          </li>
        );
      })}
    </ol>
  );
}

function RankingList({ entries, onPlay }: Pick<PanelProps, 'entries' | 'onPlay'>) {
  if (!entries.length) {
    return <EmptyShelf ranking />;
  }
  return (
    <ol className="blind-box-ranking">
      {entries.map((entry) => (
        <li key={entry.key} data-rank={entry.rank}>
          <span className="blind-box-rank">{twoDigits(entry.rank)}</span>
          <img
            src={safeCoverUrl(entry.coverUrl)}
            alt=""
            loading="lazy"
            onError={replaceBrokenCover}
          />
          <span className="blind-box-rank-copy">
            <b>{entry.title}</b>
            <small>
              {entry.artist} · {entry.styleLabel}
            </small>
          </span>
          <span className="blind-box-rank-figures">
            <b title="被收藏次数">
              <Icon name="heart" />
              {entry.favoriteCount}
            </b>
            <small title="被抽取次数">{entry.drawCount}</small>
          </span>
          <IconButton
            icon="play"
            disabled={!onPlay}
            data-blind-box-rank-play={entry.key}
            aria-label={`播放 ${entry.title}`}
            onClick={() => onPlay?.(entry)}
          />
        </li>
      ))}
    </ol>
  );
}

export function BlindBoxPanel({
  tab,
  metric,
  favorites,
  favoritesTotal,
  entries,
  poolTotal,
  feedback,
  busy,
  saving,
  onTab,
  onMetric,
  onOpen,
  onUnfavorite,
  onPlay,
}: PanelProps) {
  const id = useId();
  return (
    <aside className="blind-box-panel" aria-label="盲盒收藏与榜单">
      <div className="blind-box-panel-label" aria-hidden="true">
        BOX ARCHIVE <span>{tab === 'favorites' ? '01' : '02'} / 02</span>
      </div>
      <TabButtons
        id={id}
        className="blind-box-tabs"
        label="盲盒面板"
        selected={tab}
        options={TABS}
        panelId={() => `${id}-panel`}
        dataAttribute="data-blind-box-tab"
        onSelect={onTab}
      />
      <div
        className="blind-box-panel-content"
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-${tab}`}
      >
        <div
          className="blind-box-metric"
          role="group"
          aria-label="榜单排序"
          data-blind-box-metric-bar
          hidden={tab !== 'ranking'}
        >
          {METRICS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              data-blind-box-metric={value}
              aria-pressed={metric === value}
              onClick={() => onMetric(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="blind-box-panel-body" data-blind-box-panel-body>
          {feedback ? (
            <p className="blind-box-empty" role="status">
              {feedback}
            </p>
          ) : tab === 'favorites' ? (
            <FavoritesList {...{ favorites, onOpen, onUnfavorite, busy, saving }} />
          ) : (
            <RankingList entries={entries} onPlay={onPlay} />
          )}
        </div>
      </div>
      <footer>
        <span data-blind-box-pool>{poolTotal === null ? '曲库 —' : `曲库 ${poolTotal} 首`}</span>
        <span>收藏 {favoritesTotal} 箱</span>
      </footer>
    </aside>
  );
}
