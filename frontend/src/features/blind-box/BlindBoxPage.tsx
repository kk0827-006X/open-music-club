import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BlindBoxError,
  createBlindBoxClient,
  toBlindBoxSong,
  type BlindBox,
  type BlindBoxClient,
  type BlindBoxSummary,
  type BlindBoxTrack,
  type RankingEntry,
  type RankingMetric,
} from '../../services/music/blind-box.ts';
import type { MusicActions } from '../../shared/music.ts';
import { usePageVisibility, useReducedMotion } from '../../shared/react/hooks.ts';
import { BlindBoxPanel, type PanelTab } from './BlindBoxPanel.tsx';
import { BlindBoxResults } from './BlindBoxResults.tsx';
import { BlindBoxStage } from './BlindBoxStage.tsx';

const DRAW_STYLE = 'all';
const delay = (milliseconds: number) =>
  new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));
const feedback = (error: unknown, fallback: string) =>
  error instanceof BlindBoxError ? error.message : fallback;

export interface BlindBoxPageProps extends Partial<MusicActions> {
  active?: boolean;
  presentationActive?: boolean;
  client?: BlindBoxClient;
  onNavigateUpload?: () => void;
}

export function BlindBoxPage({
  active = true,
  presentationActive = active,
  play,
  enqueue,
  client: injectedClient,
  onNavigateUpload,
}: BlindBoxPageProps) {
  const visible = usePageVisibility(presentationActive, 260);
  const reduced = useReducedMotion();
  const client = useMemo(() => injectedClient ?? createBlindBoxClient(), [injectedClient]);
  const [count, setCount] = useState(3);
  const [box, setBox] = useState<BlindBox | null>(null);
  const [revealed, setRevealed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [focusedTrack, setFocusedTrack] = useState<BlindBoxTrack | null>(null);
  const [status, setStatus] = useState('');
  const [hint, setHint] = useState('');
  const [emptyLibrary, setEmptyLibrary] = useState(false);
  const [tab, setTab] = useState<PanelTab>('favorites');
  const [metric, setMetric] = useState<RankingMetric>('favorite');
  const [favorites, setFavorites] = useState<BlindBoxSummary[]>([]);
  const [favoritesTotal, setFavoritesTotal] = useState(0);
  const [ranking, setRanking] = useState<RankingEntry[]>([]);
  const [poolTotal, setPoolTotal] = useState<number | null>(null);
  const [favoritesError, setFavoritesError] = useState('');
  const [rankingError, setRankingError] = useState('');
  const [collectionRevision, setCollectionRevision] = useState(0);
  const operation = useRef(0);
  const page = useRef<HTMLElement>(null);
  const results = useRef<HTMLElement>(null);

  // 切出后再回来会重查曲库，上传完成后无需手动刷新整页。
  useEffect(() => {
    if (!active) return;
    let current = true;
    void client.styles().then(
      ({ total }) => {
        if (current) setPoolTotal(total);
      },
      () => {
        if (current) setPoolTotal(null);
      },
    );
    return () => {
      current = false;
    };
  }, [active, client, collectionRevision]);

  useEffect(() => {
    if (!active || tab !== 'favorites') return;
    let current = true;
    void client.favorites().then(
      ({ boxes, total }) => {
        if (!current) return;
        setFavorites(boxes);
        setFavoritesTotal(total);
        setFavoritesError('');
      },
      (error) => {
        if (current) setFavoritesError(feedback(error, '收藏读取失败，请稍后重试'));
      },
    );
    return () => {
      current = false;
    };
  }, [active, client, collectionRevision, tab]);

  useEffect(() => {
    if (!active || tab !== 'ranking') return;
    let current = true;
    void client.ranking(metric, DRAW_STYLE).then(
      ({ entries }) => {
        if (!current) return;
        setRanking(entries);
        setRankingError('');
      },
      (error) => {
        if (current) setRankingError(feedback(error, '榜单读取失败，请稍后重试'));
      },
    );
    return () => {
      current = false;
    };
  }, [active, client, collectionRevision, metric, tab]);

  useEffect(
    () => () => {
      operation.current += 1;
    },
    [],
  );

  async function draw() {
    if (busy) return;
    const request = ++operation.current;
    const current = () => operation.current === request;
    const startedAt = Date.now();
    setBusy(true);
    setSpinning(true);
    setBox(null);
    setRevealed(0);
    setHint('');
    setEmptyLibrary(false);
    setStatus('');
    try {
      const next = await client.draw(DRAW_STYLE, count);
      if (!reduced) await delay(Math.max(0, 1100 - (Date.now() - startedAt)));
      if (!current()) return;
      setSpinning(false);
      setBox(next);
      if (reduced) {
        setRevealed(next.tracks.length);
      } else {
        for (const [index, track] of next.tracks.entries()) {
          setFocusedTrack(track);
          await delay(820);
          if (!current()) return;
          setRevealed(index + 1);
          await delay(240);
          if (!current()) return;
        }
      }
      setStatus(`已抽到 ${next.tracks.length} 首`);
      setCollectionRevision((value) => value + 1);
    } catch (error) {
      if (current()) {
        setHint(feedback(error, '抽取失败，请稍后重试'));
        setEmptyLibrary(error instanceof BlindBoxError && error.status === 409);
      }
    } finally {
      if (current()) {
        setSpinning(false);
        setFocusedTrack(null);
        setBusy(false);
      }
    }
  }

  async function openBox(id: number) {
    if (busy) return;
    const request = ++operation.current;
    setBusy(true);
    try {
      const opened = await client.box(id);
      if (operation.current !== request) return;
      setBox(opened);
      setRevealed(opened.tracks.length);
      setStatus(`已打开收藏的盲盒 #${id}`);
    } catch (error) {
      if (operation.current === request) setStatus(feedback(error, '打开失败，请稍后重试'));
    } finally {
      if (operation.current === request) setBusy(false);
    }
  }

  async function toggleFavorite(id: number, next: boolean) {
    if (saving) return;
    setSaving(true);
    try {
      const updated = await (next ? client.favorite(id) : client.unfavorite(id));
      setBox((previous) => (previous?.id === updated.id ? updated : previous));
      if (!next) setFavorites((items) => items.filter((item) => item.id !== id));
      setFavoritesTotal((total) => Math.max(0, total + (next ? 1 : -1)));
      setStatus(next ? '已收藏这个盲盒' : '已取消收藏');
      setCollectionRevision((value) => value + 1);
    } catch (error) {
      setStatus(feedback(error, '收藏失败，请稍后重试'));
    } finally {
      setSaving(false);
    }
  }

  async function playSong(track: BlindBoxTrack | RankingEntry) {
    if (!play || ('available' in track && track.available === false)) return;
    try {
      await play(toBlindBoxSong(track));
    } catch {
      setStatus('歌曲暂不可播放');
    }
  }

  function enqueueTrack(track: BlindBoxTrack) {
    if (!enqueue || track.available === false) return;
    enqueue(toBlindBoxSong(track));
  }

  function enqueueAll() {
    if (!box || !enqueue) return;
    const available = box.tracks.filter((track) => track.available !== false);
    for (const track of available) enqueue(toBlindBoxSong(track));
  }

  function switchMetric(next: RankingMetric) {
    if (next === metric) return;
    setRanking([]);
    setRankingError('');
    setMetric(next);
  }

  return (
    <section
      ref={page}
      className="blind-box-page"
      data-blind-box-page
      data-active={presentationActive}
      hidden={!visible}
      inert={!active}
      aria-label="音乐盲盒"
    >
      <header className="blind-box-heading">
        <h2>音乐盲盒</h2>
        <span lang="en">MYSTERY BOX</span>
        <i aria-hidden="true" />
      </header>
      <BlindBoxStage
        active={active}
        reduced={reduced}
        busy={busy}
        spinning={spinning}
        count={count}
        boxId={box?.id}
        focusedTrack={focusedTrack}
        hint={hint}
        onCountChange={setCount}
        onViewTracks={() => {
          const scroller = page.current;
          const list = results.current;
          if (!scroller || !list) return;
          list.focus({ preventScroll: true });
          // 仅滚动盲盒内容，避免外层档案墙跟随焦点滚动。
          scroller.scrollTo({
            top: list.offsetTop,
            behavior: reduced ? 'instant' : 'smooth',
          });
        }}
        onDraw={() => void draw()}
        onNavigateUpload={emptyLibrary ? onNavigateUpload : undefined}
      />
      <BlindBoxResults
        ref={results}
        box={box}
        revealed={revealed}
        busy={busy}
        saving={saving}
        status={status}
        onDraw={() => void draw()}
        onFavorite={() => {
          if (box) void toggleFavorite(box.id, !box.favorited);
        }}
        onPlay={play && ((track) => void playSong(track))}
        onEnqueue={enqueue && enqueueTrack}
        onEnqueueAll={enqueue && enqueueAll}
      />
      <BlindBoxPanel
        tab={tab}
        metric={metric}
        favorites={favorites}
        favoritesTotal={favoritesTotal}
        entries={ranking}
        poolTotal={poolTotal}
        feedback={tab === 'favorites' ? favoritesError : rankingError}
        busy={busy}
        saving={saving}
        onTab={setTab}
        onMetric={switchMetric}
        onOpen={(id) => void openBox(id)}
        onUnfavorite={(id) => void toggleFavorite(id, false)}
        onPlay={play && ((track) => void playSong(track))}
      />
    </section>
  );
}

export default BlindBoxPage;
