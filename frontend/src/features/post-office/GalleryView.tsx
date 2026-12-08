import { Icon } from '../../shared/react/ui.tsx';
import {
  formatDateTime,
  type PostCollection,
  type PostLetter,
} from '../../services/post-office.ts';
import { stationeryClass } from './helpers.ts';
import { LetterTrackCard, PostmarkBadges } from './LetterParts.tsx';

export function GalleryView({
  letters,
  hasMore,
  collection,
  loading,
  status,
  onPlay,
  onReply,
  onLoadMore,
}: {
  letters: PostLetter[];
  hasMore: boolean;
  collection: PostCollection | null;
  loading: boolean;
  status: { text: string; error: boolean };
  onPlay: (letter: PostLetter) => void;
  onReply: (letter: PostLetter) => void;
  onLoadMore: () => void;
}) {
  return (
    <div className="post-gallery">
      <section className="post-wall">
        <header className="post-section-head">
          <div>
            <p className="post-section-eyebrow">POSTCARD WALL / 明信片墙</p>
            <h3>双方同意才出现的信</h3>
            <small>没有点赞、没有评论，只有播放和回一张。任一方撤回同意，信件立即下墙。</small>
          </div>
        </header>

        {letters.length ? (
          <div className="post-wall-grid">
            {letters.map((letter) => (
              <article key={letter.id} className={`post-wall-card ${stationeryClass(letter)}`}>
                <header>
                  <span>NO.{String(letter.id).padStart(4, '0')}</span>
                  <time>{formatDateTime(letter.deliverAt)}</time>
                </header>
                <p className="post-wall-note">{letter.note || '（只寄来一首歌）'}</p>
                <LetterTrackCard track={letter.track} />
                <footer>
                  <span className="post-wall-peer">
                    {letter.sender.anonymous ? '匿名寄件人' : letter.sender.nickname} →{' '}
                    {letter.recipient.nickname}
                  </span>
                  <span className="post-wall-actions">
                    <button
                      type="button"
                      className="post-ghost-button"
                      data-post-play={letter.id}
                      disabled={!letter.track?.playable}
                      onClick={() => onPlay(letter)}
                    >
                      <Icon name="playerPlay" filled />
                      <span>播放</span>
                    </button>
                    <button
                      type="button"
                      className="post-ghost-button"
                      data-post-reply={letter.id}
                      disabled={!letter.permissions.reply}
                      onClick={() => onReply(letter)}
                    >
                      回一张
                    </button>
                  </span>
                </footer>
                {letter.postmarks.length > 0 && (
                  <div className="post-wall-marks">
                    <PostmarkBadges postmarks={letter.postmarks} />
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          !loading && (
            <p className="post-empty">墙上还没有信。读完一封信后，双方都同意，就能把它贴上来。</p>
          )
        )}

        {status.text && (
          <p
            className="post-field-hint"
            data-post-wall-status
            data-error={status.error}
            role="status"
          >
            {status.text}
          </p>
        )}

        {hasMore && (
          <button
            type="button"
            className="post-ghost-button"
            data-post-wall-more
            disabled={loading}
            onClick={onLoadMore}
          >
            {loading ? '读取中…' : '加载更多'}
          </button>
        )}
      </section>

      <section className="post-collection">
        {collection ? (
          <>
            <header className="post-section-head">
              <div>
                <p className="post-section-eyebrow">COLLECTION / 收藏册</p>
                <h3>邮票、信纸与邮戳</h3>
                <small>邮票与信纸由寄信、读信、长卷等行为解锁；邮戳由信件时间派生。</small>
              </div>
              <div className="post-collection-stats">
                <span>
                  <b>{collection.stats.sent}</b>
                  <small>寄出</small>
                </span>
                <span>
                  <b>{collection.stats.received}</b>
                  <small>收到</small>
                </span>
                <span>
                  <b>{collection.stats.distinctPenPals}</b>
                  <small>笔友</small>
                </span>
                <span>
                  <b>{collection.stats.maxThreadLength}</b>
                  <small>最长长卷</small>
                </span>
              </div>
            </header>

            <h4 className="post-section-subtitle">
              邮票 {collection.stamps.filter((stamp) => stamp.acquired).length} /{' '}
              {collection.stamps.length}
            </h4>
            <ul className="post-collection-stamps">
              {collection.stamps.map((stamp) => (
                <li key={stamp.id} className={stamp.acquired ? 'is-acquired' : 'is-locked'}>
                  <b aria-hidden="true">{stamp.glyph}</b>
                  <strong>{stamp.name}</strong>
                  <small>{stamp.english}</small>
                  <span>{stamp.acquired ? '已收藏' : '尚未获得'}</span>
                </li>
              ))}
            </ul>

            <h4 className="post-section-subtitle">
              信纸 {collection.stationery.filter((item) => item.unlocked).length} /{' '}
              {collection.stationery.length}
            </h4>
            <ul className="post-collection-stationery">
              {collection.stationery.map((item) => (
                <li
                  key={item.id}
                  className={`${item.className}${item.unlocked ? ' is-acquired' : ' is-locked'}`}
                >
                  <span className="post-stationery-swatch" aria-hidden="true" />
                  <strong>{item.name}</strong>
                  <small>{item.english}</small>
                  <span>{item.unlocked ? '已解锁' : '未解锁'}</span>
                </li>
              ))}
            </ul>

            <h4 className="post-section-subtitle">邮戳</h4>
            <ul className="post-collection-postmarks">
              {collection.postmarks.map((mark) => (
                <li key={mark.id}>
                  <b aria-hidden="true">{mark.glyph}</b>
                  <strong>{mark.name}</strong>
                  <small>{mark.english}</small>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="post-empty">收藏册读取中…</p>
        )}
      </section>
    </div>
  );
}
