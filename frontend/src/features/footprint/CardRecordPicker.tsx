import type { Dispatch, SetStateAction } from 'react';
import type { FootprintEvent } from '../../services/music/footprint.ts';
import { safeCoverUrl } from '../../shared/music.ts';
import { formatClock, formatDate } from './format.ts';

type Props = {
  events: FootprintEvent[];
  todayEvents?: FootprintEvent[];
  selected: number[];
  setSelected: Dispatch<SetStateAction<number[]>>;
  offset: number;
  disabled: boolean;
  loading: boolean;
  onPickToday(): void;
  onGenerate(trigger: HTMLButtonElement): void;
};

export function CardRecordPicker({
  events,
  todayEvents,
  selected,
  setSelected,
  offset,
  disabled,
  loading,
  onPickToday,
  onGenerate,
}: Props) {
  const dailyIds = new Set(todayEvents?.map((event) => event.id));
  const visibleEvents = todayEvents
    ? [...todayEvents, ...events.filter((event) => !dailyIds.has(event.id))]
    : events;
  const selectedIds = new Set(selected);

  return (
    <>
      <div className="fp-picker">
        <div className="fp-picker-head">
          <h4>选择听歌记录</h4>
          <span>{todayEvents ? selected.length : `${selected.length}/12`} 已选</span>
          <button
            type="button"
            className="fp-ghost"
            data-fp-pick-today
            disabled={disabled}
            onClick={onPickToday}
          >
            {todayEvents ? '取消今日全选' : '全选今日已听'}
          </button>
        </div>
        <ul className="fp-picker-list">
          {visibleEvents.map((event) => (
            <li key={event.id}>
              <label>
                <input
                  type="checkbox"
                  data-fp-pick={event.id}
                  checked={selectedIds.has(event.id)}
                  disabled={
                    disabled ||
                    (todayEvents
                      ? !dailyIds.has(event.id)
                      : !selectedIds.has(event.id) && selected.length >= 12)
                  }
                  onChange={(change) => {
                    const checked = change.target.checked;
                    setSelected((previous) => {
                      if (!checked) return previous.filter((id) => id !== event.id);
                      if (todayEvents || previous.length < 12) return [...previous, event.id];
                      return previous;
                    });
                  }}
                />
                <img src={safeCoverUrl(event.coverUrl)} alt="" loading="lazy" />
                <span>
                  <strong>{event.title}</strong>
                  <small>
                    {event.artist} · {formatDate(event.playedAt, offset)}{' '}
                    {formatClock(event.playedAt, offset)}
                  </small>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {!visibleEvents.length && !loading && <p className="fp-empty">还没有可选择的足迹</p>}
      </div>
      <div className="fp-studio-actions">
        <button
          type="button"
          data-fp-generate
          disabled={disabled || !selected.length}
          onClick={(event) => onGenerate(event.currentTarget)}
        >
          生成回忆卡片
        </button>
      </div>
    </>
  );
}
