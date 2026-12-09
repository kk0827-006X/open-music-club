import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isPostOfficeAbort,
  letterToSong,
  postOfficeErrorMessage,
  type PenPal,
  type PenPalRoute,
  type PostBlock,
  type PostCity,
  type PostCollection,
  type PostLetter,
  type PostMember,
  type PostOfficeClient,
  type PostOverview,
  type PostSettings,
} from '../../services/post-office.ts';
import { useLatest } from '../../shared/react/hooks.ts';
import { FALLBACK_COVER, type SearchItem } from '../../shared/music.ts';
import { completeNeteaseSongCovers } from '../../services/music/search.ts';
import type { ComposeInitial, ConfirmDialogState, MailboxDirection, PostSection } from './types.ts';
import { usePostOfficeActions } from './usePostOfficeActions.ts';

export function usePostOfficeState({
  active,
  api,
  play,
  enqueue,
  loadProfile,
  finishSection,
}: {
  active: boolean;
  api: PostOfficeClient;
  play: (song: SearchItem) => Promise<void> | void;
  enqueue: (song: SearchItem) => void;
  loadProfile?: () => Promise<{ nickname?: string } | null>;
  finishSection: () => void;
}) {
  const latest = useLatest({ active, loadProfile, finishSection });
  const [section, setSection] = useState<PostSection>('inbox');
  const [box, setBox] = useState<MailboxDirection>('in');
  const [filter, setFilter] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [penPalFilter, setPenPalFilter] = useState<{ id: number; name: string } | null>(null);
  const [composing, setComposing] = useState<ComposeInitial | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [overview, setOverview] = useState<PostOverview | null>(null);
  const [senderName, setSenderName] = useState('当前账号');
  const [letters, setLetters] = useState<PostLetter[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selectedLetter, setSelectedLetter] = useState<PostLetter | null>(null);
  const [thread, setThread] = useState<PostLetter[] | null>(null);
  const [wallLetters, setWallLetters] = useState<PostLetter[]>([]);
  const [wallCursor, setWallCursor] = useState<string | null>(null);
  const [collection, setCollection] = useState<PostCollection | null>(null);
  const [penPals, setPenPals] = useState<PenPal[]>([]);
  const [route, setRoute] = useState<PenPalRoute | null>(null);
  const [trashLetters, setTrashLetters] = useState<PostLetter[]>([]);
  const [members, setMembers] = useState<PostMember[]>([]);
  const [settings, setSettings] = useState<PostSettings | null>(null);
  const [blocks, setBlocks] = useState<PostBlock[]>([]);
  const [cities, setCities] = useState<PostCity[]>([]);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState>(null);

  const [feedback, setFeedback] = useState({ text: '', error: false });
  const [detailStatus, setDetailStatus] = useState({ text: '', error: false });
  const [wallStatus, setWallStatus] = useState({ text: '', error: false });
  const [cityStatus, setCityStatus] = useState({ text: '', error: false });
  const [prefsStatus, setPrefsStatus] = useState({ text: '', error: false });

  const requestRef = useRef<AbortController | null>(null);
  const citiesLoadedRef = useRef(false);
  const profileLoadedRef = useRef(false);
  const collectionRef = useRef<PostCollection | null>(null);
  collectionRef.current = collection;

  const refreshWallCovers = useCallback(async (letters: PostLetter[], signal: AbortSignal) => {
    const missing = letters.flatMap((letter) => {
      if (letter.track?.source !== 'netease') return [];
      const item = letterToSong(letter);
      return item?.coverUrl === FALLBACK_COVER ? [item] : [];
    });
    if (!missing.length) return;
    try {
      const completed = await completeNeteaseSongCovers(missing, window.fetch.bind(window), signal);
      if (signal.aborted) return;
      const covers = new Map(
        completed
          .filter((item) => item.coverUrl !== FALLBACK_COVER)
          .map((item) => [item.key, item.coverUrl]),
      );
      if (!covers.size) return;
      setWallLetters((previous) =>
        previous.map((letter) => {
          const coverUrl = letter.track && covers.get(letter.track.key);
          return coverUrl && letter.track
            ? { ...letter, track: { ...letter.track, coverUrl } }
            : letter;
        }),
      );
    } catch {
      // 切页或封面暂时不可用时，已显示的明信片仍可阅读和播放。
    }
  }, []);

  const refreshOverview = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await api.overview(signal);
        if (!signal?.aborted) setOverview(next);
      } catch {
        // 概览失败不阻塞主内容展示。
      }
    },
    [api],
  );

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void refreshOverview(controller.signal);
    if (!profileLoadedRef.current && latest.current.loadProfile) {
      profileLoadedRef.current = true;
      void latest.current
        .loadProfile()
        .then((profile) => {
          if (!controller.signal.aborted && profile?.nickname) setSenderName(profile.nickname);
        })
        .catch(() => {
          profileLoadedRef.current = false;
        });
    }
    return () => controller.abort();
  }, [active, latest, refreshOverview]);

  useEffect(() => {
    requestRef.current?.abort();
    if (!active) {
      setLoading(false);
      setPrefsOpen(false);
      setConfirmDialog(null);
      return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    const { signal } = controller;

    if (composing) {
      setLoading(true);
      void api
        .members(signal)
        .then((list) => {
          if (!signal.aborted) setMembers(list);
        })
        .catch((error) => {
          if (!signal.aborted && !isPostOfficeAbort(error))
            setFeedback({ text: postOfficeErrorMessage(error, '好友列表读取失败'), error: true });
        })
        .finally(() => {
          if (!signal.aborted) {
            setLoading(false);
            latest.current.finishSection();
          }
        });
      return () => controller.abort();
    }

    setLoading(true);
    const load = async () => {
      if (section === 'inbox') {
        if (activeSearch) {
          const page = await api.search(activeSearch, undefined, signal);
          if (signal.aborted) return;
          setLetters(page.letters);
          setCursor(page.nextCursor);
        } else if (box === 'in') {
          const page = await api.inbox(
            { unread: filter === 'unread', penPalId: penPalFilter?.id },
            signal,
          );
          if (signal.aborted) return;
          setLetters(page.letters);
          setCursor(page.nextCursor);
          setOverview((prev) => (prev ? { ...prev, unread: page.unread } : prev));
        } else {
          const page = await api.outbox({ status: filter || undefined }, signal);
          if (signal.aborted) return;
          setLetters(page.letters);
          setCursor(page.nextCursor);
          setOverview((prev) => (prev ? { ...prev, outbox: page.counts } : prev));
        }
      } else if (section === 'gallery') {
        const [wall, col] = await Promise.all([
          api.wall(undefined, signal),
          collectionRef.current ? Promise.resolve(collectionRef.current) : api.collection(signal),
        ]);
        if (signal.aborted) return;
        setWallLetters(wall.letters);
        setWallCursor(wall.nextCursor);
        setCollection(col);
        void refreshWallCovers(wall.letters, signal);
      } else if (section === 'penpals') {
        const [items, nextSettings, nextCities] = await Promise.all([
          api.penPals(signal),
          api.settings(signal).catch(() => null),
          citiesLoadedRef.current ? Promise.resolve(null) : api.cities(signal).catch(() => null),
        ]);
        if (signal.aborted) return;
        setPenPals(items);
        if (nextSettings) setSettings(nextSettings);
        if (nextCities) {
          citiesLoadedRef.current = true;
          setCities(nextCities);
        }
      } else if (section === 'trash') {
        const page = await api.trash(signal);
        if (signal.aborted) return;
        setTrashLetters(page.letters);
      }
    };

    void load()
      .catch((error) => {
        if (!signal.aborted && !isPostOfficeAbort(error))
          setFeedback({ text: postOfficeErrorMessage(error, '邮局内容读取失败'), error: true });
      })
      .finally(() => {
        if (!signal.aborted) {
          setLoading(false);
          latest.current.finishSection();
        }
      });

    return () => controller.abort();
  }, [
    active,
    api,
    section,
    box,
    filter,
    activeSearch,
    penPalFilter,
    composing,
    reloadTick,
    latest,
    refreshWallCovers,
  ]);

  const loadMoreLetters = async () => {
    const signal = requestRef.current?.signal;
    if (!cursor || loading || !signal || signal.aborted) return;
    setLoading(true);
    try {
      const page = activeSearch
        ? await api.search(activeSearch, cursor, signal)
        : box === 'in'
          ? await api.inbox(
              { cursor, unread: filter === 'unread', penPalId: penPalFilter?.id },
              signal,
            )
          : await api.outbox({ cursor, status: filter || undefined }, signal);
      if (signal.aborted) return;
      setLetters((prev) => [...prev, ...page.letters]);
      setCursor(page.nextCursor);
    } catch (error) {
      if (!signal.aborted && !isPostOfficeAbort(error))
        setFeedback({ text: postOfficeErrorMessage(error, '加载更多失败'), error: true });
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  const loadMoreWall = async () => {
    const signal = requestRef.current?.signal;
    if (!wallCursor || loading || !signal || signal.aborted) return;
    setLoading(true);
    try {
      const page = await api.wall(wallCursor, signal);
      if (signal.aborted) return;
      setWallLetters((prev) => [...prev, ...page.letters]);
      setWallCursor(page.nextCursor);
      void refreshWallCovers(page.letters, signal);
    } catch (error) {
      if (!signal.aborted && !isPostOfficeAbort(error))
        setWallStatus({ text: postOfficeErrorMessage(error, '明信片加载失败'), error: true });
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  const actions = usePostOfficeActions({
    api,
    play,
    enqueue,
    busy,
    setBusy,
    setLoading,
    overview,
    setOverview,
    settings,
    setSettings,
    route,
    setRoute,
    confirmDialog,
    setConfirmDialog,
    setLetters,
    setSelectedLetter,
    setThread,
    setCollection,
    setBlocks,
    setMembers,
    setPrefsOpen,
    setFeedback,
    setDetailStatus,
    setWallStatus,
    setCityStatus,
    setPrefsStatus,
    refreshOverview,
    triggerReload: () => setReloadTick((value) => value + 1),
  });

  return {
    section,
    setSection,
    box,
    setBox,
    filter,
    setFilter,
    searchDraft,
    setSearchDraft,
    activeSearch,
    setActiveSearch,
    penPalFilter,
    setPenPalFilter,
    composing,
    setComposing,
    overview,
    senderName,
    letters,
    cursor,
    selectedLetter,
    setSelectedLetter,
    thread,
    setThread,
    wallLetters,
    wallCursor,
    collection,
    penPals,
    route,
    setRoute,
    trashLetters,
    members,
    settings,
    blocks,
    cities,
    loading,
    busy,
    prefsOpen,
    setPrefsOpen,
    confirmDialog,
    setConfirmDialog,
    feedback,
    setFeedback,
    detailStatus,
    wallStatus,
    cityStatus,
    prefsStatus,
    refreshOverview,
    loadMoreLetters,
    loadMoreWall,
    ...actions,
  };
}
