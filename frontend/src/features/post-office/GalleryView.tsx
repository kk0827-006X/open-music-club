import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../../shared/react/hooks.ts';
import { IconButton, Modal } from '../../shared/react/ui.tsx';
import { safeCoverUrl } from '../../shared/music.ts';
import type { PostLetter } from '../../services/post-office.ts';

function postcardNumber(letter: PostLetter) {
  return `NO.${String(letter.id).padStart(4, '0')}`;
}

function postcardPeers(letter: PostLetter) {
  return `${letter.sender.anonymous ? '匿名寄件人' : letter.sender.nickname} → ${letter.recipient.nickname}`;
}

function PostcardPlay({
  letter,
  onPlay,
  inList = false,
}: {
  letter: PostLetter;
  onPlay: (letter: PostLetter) => void;
  inList?: boolean;
}) {
  return (
    <span className="user-track-actions">
      <IconButton
        icon="play"
        className="user-icon-button user-play-button post-wall-play"
        data-post-play={inList ? letter.id : undefined}
        disabled={!letter.track?.playable}
        aria-label={letter.track ? `播放 ${letter.track.title}` : '没有随信歌曲'}
        title={letter.track?.playable ? '播放' : '暂不可用'}
        onClick={() => onPlay(letter)}
      />
    </span>
  );
}

function animatePostcard(
  source: HTMLElement,
  surface: HTMLElement,
  cover: HTMLImageElement,
  body: HTMLElement,
  backdrop: HTMLElement,
  opening: boolean,
) {
  const thumbnail = source.querySelector('img');
  const row = source.getBoundingClientRect();
  const card = surface.getBoundingClientRect();
  if (!thumbnail || !row.width || !row.height || !card.width || !card.height) return [];

  const from = thumbnail.getBoundingClientRect();
  const to = cover.getBoundingClientRect();
  if (!from.width || !from.height || !to.width || !to.height) return [];
  const scaleX = row.width / card.width;
  const scaleY = row.height / card.height;
  const frames = (keyframes: Keyframe[]) =>
    opening
      ? keyframes
      : [...keyframes].reverse().map((frame) => ({
          ...frame,
          ...(frame.offset == null ? {} : { offset: 1 - frame.offset }),
        }));
  const options: KeyframeAnimationOptions = {
    duration: 480,
    easing: 'cubic-bezier(.25, .65, .3, 1)',
    fill: 'both',
  };
  return [
    surface.animate(
      frames([
        {
          transform: `translate(${row.left - card.left}px, ${row.top - card.top}px) scale(${scaleX}, ${scaleY})`,
          opacity: 0,
          offset: 0,
        },
        { opacity: 1, offset: 0.32 },
        { transform: 'none', opacity: 1, offset: 1 },
      ]),
      options,
    ),
    // 封面在卡片内部，先抵消外层的缩放，再与列表里的缩略图对齐。
    cover.animate(
      frames([
        {
          transform: `translate(${(from.left - row.left) / scaleX - (to.left - card.left)}px, ${(from.top - row.top) / scaleY - (to.top - card.top)}px) scale(${from.width / (to.width * scaleX)}, ${from.height / (to.height * scaleY)})`,
        },
        { transform: 'none' },
      ]),
      options,
    ),
    body.animate(frames([{ opacity: 0 }, { opacity: 0, offset: 0.24 }, { opacity: 1 }]), options),
    backdrop.animate(frames([{ opacity: 0 }, { opacity: 1 }]), options),
  ];
}

export function GalleryView({
  active,
  letters,
  hasMore,
  loading,
  status,
  onPlay,
  onReply,
  onLoadMore,
}: {
  active: boolean;
  letters: PostLetter[];
  hasMore: boolean;
  loading: boolean;
  status: { text: string; error: boolean };
  onPlay: (letter: PostLetter) => void;
  onReply: (letter: PostLetter) => void;
  onLoadMore: () => void;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const id = useId();
  const reducedMotion = useReducedMotion();
  const sourceRef = useRef<HTMLElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const coverRef = useRef<HTMLImageElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const animationsRef = useRef<Animation[]>([]);
  const closingRef = useRef(false);
  const selected = active ? letters.find((letter) => letter.id === selectedId) : undefined;
  const isOpen = Boolean(selected);

  const start = (opening: boolean) => {
    const source = sourceRef.current;
    const surface = surfaceRef.current;
    const cover = coverRef.current;
    const body = bodyRef.current;
    const backdrop = backdropRef.current;
    if (reducedMotion || !source?.isConnected || !surface?.animate || !cover || !body || !backdrop)
      return [];
    return animatePostcard(source, surface, cover, body, backdrop, opening);
  };

  useLayoutEffect(() => {
    if (!isOpen) return;
    bodyRef.current?.focus({ preventScroll: true });
    animationsRef.current = start(true);
    return () => {
      for (const animation of animationsRef.current) animation.cancel();
      animationsRef.current = [];
      closingRef.current = false;
    };
  }, [isOpen, reducedMotion]);

  useEffect(() => {
    if (!active) setSelectedId(null);
  }, [active]);

  const close = () => {
    if (closingRef.current) return;
    const opening = animationsRef.current;
    const reversing =
      !reducedMotion && opening.some((animation) => animation.playState === 'running');
    if (reversing) opening.forEach((animation) => animation.reverse());
    else {
      opening.forEach((animation) => animation.cancel());
      animationsRef.current = start(false);
    }
    const closing = animationsRef.current;
    if (!closing.length) {
      setSelectedId(null);
      return;
    }
    closingRef.current = true;
    void Promise.allSettled(closing.map((animation) => animation.finished)).then(() => {
      if (animationsRef.current === closing) setSelectedId(null);
    });
  };

  return (
    <section className="post-wall" aria-labelledby={`${id}-wall`}>
      <header className="post-section-head">
        <div>
          <p className="post-section-eyebrow">POSTCARD WALL</p>
          <h3 id={`${id}-wall`}>明信片墙</h3>
          <small>双方同意的信件会显示在这里。</small>
        </div>
      </header>

      {letters.length ? (
        <ul className="post-wall-list">
          {letters.map((letter) => (
            <li key={letter.id} className="post-wall-card" data-post-card>
              <button
                type="button"
                className="post-wall-open"
                data-post-card-open={letter.id}
                aria-haspopup="dialog"
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  sourceRef.current = event.currentTarget.closest('[data-post-card]');
                  setSelectedId(letter.id);
                }}
              >
                <img src={safeCoverUrl(letter.track?.coverUrl)} alt="" loading="lazy" />
                <span className="post-wall-copy">
                  <strong>{postcardPeers(letter)}</strong>
                  <small>{postcardNumber(letter)}</small>
                </span>
              </button>
              <PostcardPlay letter={letter} onPlay={onPlay} inList />
            </li>
          ))}
        </ul>
      ) : (
        !loading && <p className="post-empty">墙上还没有明信片。</p>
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

      <Modal
        open={Boolean(selected)}
        onClose={close}
        closeButton={false}
        className="post-wall-dialog"
        data-post-wall-dialog
        aria-labelledby={`${id}-postcard`}
      >
        {selected && (
          <>
            <div className="post-wall-backdrop" aria-hidden="true" ref={backdropRef} />
            <div className="post-wall-sheet" ref={surfaceRef} data-post-wall-sheet>
              <img
                className="post-wall-hero"
                ref={coverRef}
                src={safeCoverUrl(selected.track?.coverUrl)}
                alt=""
              />
              <div className="post-wall-sheet-body" ref={bodyRef} tabIndex={-1}>
                <header className="post-wall-dialog-head">
                  <div>
                    <h2 id={`${id}-postcard`}>{postcardPeers(selected)}</h2>
                    <p className="post-wall-number">{postcardNumber(selected)}</p>
                  </div>
                  {selected.track && <PostcardPlay letter={selected} onPlay={onPlay} />}
                </header>
                <div
                  className="post-wall-message"
                  role="region"
                  aria-label="明信片正文"
                  tabIndex={0}
                >
                  <p>{selected.note || '这封明信片没有附上短笺。'}</p>
                </div>
                {selected.permissions.reply && (
                  <button
                    type="button"
                    className="post-ghost-button"
                    data-post-reply={selected.id}
                    onClick={() => {
                      setSelectedId(null);
                      onReply(selected);
                    }}
                  >
                    回一张
                  </button>
                )}
                {status.text && (
                  <p className="post-field-hint" data-error={status.error} role="status">
                    {status.text}
                  </p>
                )}
              </div>
            </div>
          </>
        )}
      </Modal>
    </section>
  );
}
