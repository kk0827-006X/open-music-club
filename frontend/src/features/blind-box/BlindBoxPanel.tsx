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

function FavoritesList({
  favorites,
  onOpen,
  onUnfavorite,
  busy,
  saving,
}: Pick<PanelProps, 'favorites' | 'onOpen' | 'onUnfavorite' | 'busy' | 'saving'>) {
  if (!favorites.length) {
    return <p className="blind-box-empty">还没有收藏的盲盒。</p>;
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
    return <p className="blind-box-empty">榜单还没有数据。</p>;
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
