import type { FormEvent, ReactNode } from 'react';
import { Icon } from '../../shared/react/ui.tsx';
import type { PostLetter } from '../../services/post-office.ts';
import { LetterCard } from './LetterParts.tsx';
import type { MailboxDirection } from './types.ts';

const INBOX_FILTERS = [
  ['', '全部来信'],
  ['unread', '只看未读'],
] as const;

const OUTBOX_FILTERS = [
  ['', '全部寄出'],
  ['draft', '草稿'],
  ['scheduled', '在途'],
  ['delivered', '已送达'],
  ['read', '已读'],
  ['hidden', '已被移除'],
] as const;

export function MailboxView({
  box,
  filter,
  searchDraft,
  activeSearch,
  penPalFilter,
  letters,
  selectedId,
  hasMore,
  loading,
  unreadCount,
  showUnread,
  onChangeBox,
  onChangeFilter,
  onChangeSearchDraft,
  onSubmitSearch,
  onClearPenPal,
  onOpenLetter,
  onLoadMore,
  detail,
}: {
  box: MailboxDirection;
  filter: string;
  searchDraft: string;
  activeSearch: string;
  penPalFilter: { id: number; name: string } | null;
  letters: PostLetter[];
  selectedId: number | null;
  hasMore: boolean;
  loading: boolean;
  unreadCount: number;
  showUnread: boolean;
  onChangeBox: (next: MailboxDirection) => void;
  onChangeFilter: (next: string) => void;
  onChangeSearchDraft: (value: string) => void;
  onSubmitSearch: (keyword: string) => void;
  onClearPenPal: () => void;
  onOpenLetter: (id: number) => void;
  onLoadMore: () => void;
  detail: ReactNode;
}) {
  const options = box === 'in' ? INBOX_FILTERS : OUTBOX_FILTERS;

  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmitSearch(searchDraft.trim());
  };

  const summary = activeSearch
    ? `检索“${activeSearch}” · ${letters.length} 封`
    : penPalFilter && box === 'in'
      ? `与 ${penPalFilter.name} 的往来 · ${letters.length} 封`
      : `${letters.length} 封`;

  return (
    <div className="post-mailbox">
      <section className="post-list-panel" data-post-list-panel aria-label="信件列表">
        <header className="post-toolbar">
          <div className="post-toolbar-top">
            <div className="post-segmented" role="group" aria-label="切换收件或寄件">
              <button
                type="button"
                data-mailbox-box="in"
                aria-pressed={box === 'in' && !activeSearch}
                onClick={() => onChangeBox('in')}
              >
                <span>收到</span>
                {showUnread && unreadCount > 0 && (
                  <b className="post-unread-badge" data-post-unread>
                    {unreadCount}
                  </b>
                )}
              </button>
              <button
                type="button"
                data-mailbox-box="out"
                aria-pressed={box === 'out' && !activeSearch}
                onClick={() => onChangeBox('out')}
              >
                <span>寄出</span>
              </button>
            </div>
            <span className="post-list-count" data-post-list-note role="status">
              {summary}
            </span>
          </div>

          {penPalFilter && box === 'in' && (
            <div className="post-filter-chip">
              <span>仅看与 {penPalFilter.name} 的往来</span>
              <button type="button" className="post-text-button" onClick={onClearPenPal}>
                查看全部
              </button>
            </div>
          )}

          <div className="post-toolbar-controls">
            <form
              className="post-search"
              data-post-search-form
              role="search"
              onSubmit={handleSearch}
            >
              <input
                type="search"
                data-post-search
                maxLength={80}
                placeholder="检索我的信件"
                aria-label="检索我的信件"
                autoComplete="off"
                value={searchDraft}
                onChange={(event) => onChangeSearchDraft(event.target.value)}
              />
              <button type="submit" aria-label="提交检索">
                <Icon name="search" />
              </button>
            </form>
            <select
              data-post-filter
              aria-label="筛选信件"
              value={filter}
              disabled={Boolean(activeSearch)}
              onChange={(event) => onChangeFilter(event.target.value)}
            >
              {options.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </header>

        <ul className="post-letter-list" data-post-list aria-busy={loading}>
          {letters.map((letter) => (
            <LetterCard
              key={letter.id}
              letter={letter}
              selected={selectedId === letter.id}
              onOpen={onOpenLetter}
            />
          ))}
          {!letters.length && !loading && (
            <li className="post-empty">
              {activeSearch
                ? '没有找到匹配的信件。'
                : box === 'in'
                  ? '收件箱还是空的。等一封来信，或点右上角写一封信。'
                  : '还没有寄出过信件。'}
            </li>
          )}
        </ul>

        {hasMore && (
          <div className="post-list-more">
            <button
              type="button"
              className="post-ghost-button"
              data-post-more
              disabled={loading}
              onClick={onLoadMore}
            >
              {loading ? '读取中…' : '加载更多'}
            </button>
          </div>
        )}
      </section>

      <section className="post-detail-panel" data-post-detail-panel aria-label="信件内容">
        {detail}
      </section>
    </div>
  );
}
