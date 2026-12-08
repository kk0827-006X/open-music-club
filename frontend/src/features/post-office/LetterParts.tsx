import { FALLBACK_COVER, safeCoverUrl } from '../../shared/music.ts';
import {
  formatDateTime,
  statusText,
  type PostLetter,
  type PostPostmark,
  type PostStamp,
  type PostTrack,
} from '../../services/post-office.ts';
import { peerLabel, previewText, stationeryClass } from './helpers.ts';

export function StampBadge({ stamp }: { stamp: PostStamp | null }) {
  if (!stamp) return null;
  return (
    <span className="post-stamp" title={stamp.name} aria-label={`邮票：${stamp.name}`}>
      <b aria-hidden="true">{stamp.glyph}</b>
      <span>{stamp.name}</span>
    </span>
  );
}

export function PostmarkBadges({ postmarks }: { postmarks: PostPostmark[] }) {
  if (!postmarks.length) return null;
  return (
    <>
      {postmarks.map((mark) => (
        <span key={mark.id} className="post-postmark" title={mark.name}>
          <b aria-hidden="true">{mark.glyph}</b>
          {mark.name}
        </span>
      ))}
    </>
  );
}

export function LetterTrackCard({ track }: { track: PostTrack | null }) {
  if (!track) {
    return <p className="post-track-empty">这封信没有附带歌曲，只留下了一段话。</p>;
  }
  const cover = track.coverUrl ? safeCoverUrl(track.coverUrl) : FALLBACK_COVER;
  return (
    <div className="post-track-line" data-post-track>
      <img src={cover} alt="" loading="lazy" />
      <div className="post-track-copy">
        <strong>{track.title}</strong>
        <small>{track.artist}</small>
      </div>
      <b className="post-source-tag" data-source={track.source}>
        {track.source === 'local' ? 'LOCAL' : 'NETEASE'}
      </b>
      {!track.playable && <span className="post-track-lost">{track.reason || '此曲已失联'}</span>}
    </div>
  );
}

export function LetterCard({
  letter,
  selected,
  onOpen,
}: {
  letter: PostLetter;
  selected: boolean;
  onOpen: (id: number) => void;
}) {
  const time = letter.deliverAt ?? letter.createdAt;
  const unread = letter.direction === 'in' && letter.status === 'delivered';
  return (
    <li className={`post-letter-list-item${unread ? ' is-unread' : ''}`}>
      <button
        type="button"
        className={`post-letter-card ${stationeryClass(letter)}`}
        data-letter-open={letter.id}
        aria-current={selected ? 'true' : undefined}
        onClick={() => onOpen(letter.id)}
      >
        <header className="post-letter-card-head">
          <span className="post-letter-index">NO.{String(letter.id).padStart(4, '0')}</span>
          <span className="post-letter-status" data-status={letter.status}>
            {statusText(letter.status)}
          </span>
          <time>{formatDateTime(time)}</time>
        </header>
        <div className="post-letter-card-body">
          <strong>{previewText(letter)}</strong>
          <small>
            {peerLabel(letter)}
            {letter.track ? ` · ${letter.track.title}` : ''}
          </small>
        </div>
        {(letter.stamp || letter.postmarks.length > 0) && (
          <footer className="post-letter-card-foot">
            <span>{letter.stamp ? letter.stamp.name : ''}</span>
            <span className="post-letter-marks">
              <PostmarkBadges postmarks={letter.postmarks.slice(0, 2)} />
            </span>
          </footer>
        )}
      </button>
    </li>
  );
}
