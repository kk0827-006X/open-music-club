import { useRef, type Dispatch, type SetStateAction } from 'react';
import {
  isPostOfficeAbort,
  letterToSong,
  postOfficeErrorMessage,
  type LetterInput,
  type PenPalRoute,
  type PostBlock,
  type PostCollection,
  type PostLetter,
  type PostMember,
  type PostOfficeClient,
  type PostOverview,
  type PostSettings,
} from '../../services/post-office.ts';
import { useLatest } from '../../shared/react/hooks.ts';
import type { SearchItem } from '../../shared/music.ts';
import type { ConfirmDialogState } from './types.ts';

type StatusMessage = { text: string; error: boolean };

export function usePostOfficeActions({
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
  triggerReload,
}: {
  api: PostOfficeClient;
  play: (song: SearchItem) => Promise<void> | void;
  enqueue: (song: SearchItem) => void;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  overview: PostOverview | null;
  setOverview: Dispatch<SetStateAction<PostOverview | null>>;
  settings: PostSettings | null;
  setSettings: Dispatch<SetStateAction<PostSettings | null>>;
  route: PenPalRoute | null;
  setRoute: Dispatch<SetStateAction<PenPalRoute | null>>;
  confirmDialog: ConfirmDialogState;
  setConfirmDialog: Dispatch<SetStateAction<ConfirmDialogState>>;
  setLetters: Dispatch<SetStateAction<PostLetter[]>>;
  setSelectedLetter: Dispatch<SetStateAction<PostLetter | null>>;
  setThread: Dispatch<SetStateAction<PostLetter[] | null>>;
  setCollection: Dispatch<SetStateAction<PostCollection | null>>;
  setBlocks: Dispatch<SetStateAction<PostBlock[]>>;
  setMembers: Dispatch<SetStateAction<PostMember[]>>;
  setPrefsOpen: Dispatch<SetStateAction<boolean>>;
  setFeedback: Dispatch<SetStateAction<StatusMessage>>;
  setDetailStatus: Dispatch<SetStateAction<StatusMessage>>;
  setWallStatus: Dispatch<SetStateAction<StatusMessage>>;
  setCityStatus: Dispatch<SetStateAction<StatusMessage>>;
  setPrefsStatus: Dispatch<SetStateAction<StatusMessage>>;
  refreshOverview: (signal?: AbortSignal) => Promise<void>;
  triggerReload: () => void;
}) {
  const latest = useLatest({ play, enqueue });
  const detailRef = useRef<AbortController | null>(null);

  const openLetter = async (letterId: number) => {
    detailRef.current?.abort();
    const controller = new AbortController();
    detailRef.current = controller;
    setDetailStatus({ text: '', error: false });
    try {
      let item = await api.letter(letterId, controller.signal);
      if (controller.signal.aborted) return;
      let gained: string[] = [];
      if (item.permissions.read) {
        const result = await api.markRead(item.id, controller.signal);
        if (controller.signal.aborted) return;
        item = result.letter;
        gained = result.stampsGained;
        setCollection(null);
        void refreshOverview();
      }
      setSelectedLetter(item);
      setThread(null);
      setLetters((prev) => prev.map((entry) => (entry.id === item.id ? item : entry)));
      if (gained.length)
        setDetailStatus({ text: `读信后获得邮票：${gained.join('、')}`, error: false });
    } catch (error) {
      if (!controller.signal.aborted && !isPostOfficeAbort(error))
        setFeedback({ text: postOfficeErrorMessage(error, '信件读取失败'), error: true });
    }
  };

  const openThread = async (rootId: number) => {
    detailRef.current?.abort();
    const controller = new AbortController();
    detailRef.current = controller;
    try {
      const data = await api.thread(rootId, controller.signal);
      if (controller.signal.aborted) return;
      setSelectedLetter((prev) => data.letters[0] ?? prev);
      setThread(data.letters);
      setDetailStatus({ text: '', error: false });
    } catch (error) {
      if (!controller.signal.aborted && !isPostOfficeAbort(error))
        setDetailStatus({ text: postOfficeErrorMessage(error, '长卷读取失败'), error: true });
    }
  };

  const openRoute = async (userId: number) => {
    setLoading(true);
    try {
      setRoute(await api.penPalRoute(userId));
    } catch (error) {
      setFeedback({ text: postOfficeErrorMessage(error, '航线读取失败'), error: true });
    } finally {
      setLoading(false);
    }
  };

  const updateLetter = async (id: number, changes: LetterInput, failureText: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const updated = await api.updateLetter(id, changes);
      setSelectedLetter(updated);
      setLetters((prev) => prev.map((entry) => (entry.id === updated.id ? updated : entry)));
      setDetailStatus({ text: '已更新', error: false });
    } catch (error) {
      setDetailStatus({ text: postOfficeErrorMessage(error, failureText), error: true });
    } finally {
      setBusy(false);
    }
  };

  const playLetter = async (letter: PostLetter, target: 'detail' | 'wall' = 'detail') => {
    const song = letterToSong(letter);
    const report = target === 'wall' ? setWallStatus : setDetailStatus;
    if (!song) return;
    if (!letter.track?.playable) {
      report({ text: letter.track?.reason || '这首歌已失联', error: true });
      return;
    }
    try {
      await latest.current.play(song);
      report({ text: '正在播放', error: false });
    } catch (error) {
      report({ text: postOfficeErrorMessage(error, '歌曲暂不可播放'), error: true });
    }
  };

  const enqueueLetter = (letter: PostLetter) => {
    const song = letterToSong(letter);
    if (!song) return;
    latest.current.enqueue(song);
    setDetailStatus({ text: '已加入播放队列', error: false });
  };

  const playThread = async (items: PostLetter[]) => {
    const playable = items
      .filter((item) => item.track?.playable)
      .map(letterToSong)
      .filter((song): song is SearchItem => Boolean(song));
    if (!playable.length) {
      setDetailStatus({ text: '这一卷里没有可播放的歌曲，正文仍可阅读。', error: true });
      return;
    }
    playable.slice(1).forEach((song) => latest.current.enqueue(song));
    setDetailStatus({ text: `按顺序播放 ${playable.length} 首可播放歌曲。`, error: false });
    try {
      await latest.current.play(playable[0]);
    } catch (error) {
      setDetailStatus({ text: postOfficeErrorMessage(error, '歌曲暂不可播放'), error: true });
    }
  };

  const openPreferences = async () => {
    setPrefsOpen(true);
    setPrefsStatus({ text: '', error: false });
    setBusy(true);
    try {
      const [nextSettings, nextBlocks, nextMembers] = await Promise.all([
        api.settings(),
        api.blocks(),
        api.members(),
      ]);
      setSettings(nextSettings);
      setBlocks(nextBlocks);
      setMembers(nextMembers);
    } catch (error) {
      setPrefsStatus({ text: postOfficeErrorMessage(error, '偏好读取失败'), error: true });
    } finally {
      setBusy(false);
    }
  };

  const toggleNotify = async (notifyInApp: boolean) => {
    setBusy(true);
    try {
      const saved = await api.saveSettings({ notifyInApp, cityId: settings?.cityId ?? null });
      setSettings(saved);
      setOverview((prev) => (prev ? { ...prev, notifyInApp: saved.notifyInApp } : prev));
      setPrefsStatus({ text: '提醒偏好已保存', error: false });
    } catch (error) {
      setPrefsStatus({ text: postOfficeErrorMessage(error, '保存失败'), error: true });
    } finally {
      setBusy(false);
    }
  };

  const saveCity = async (nextCityId: string) => {
    setBusy(true);
    setCityStatus({ text: '正在保存…', error: false });
    try {
      const saved = await api.saveSettings({
        notifyInApp: settings?.notifyInApp ?? overview?.notifyInApp ?? true,
        cityId: nextCityId || null,
      });
      setSettings(saved);
      setCityStatus({ text: '所在城市已更新', error: false });
      if (route) setRoute(await api.penPalRoute(route.penPal.id));
    } catch (error) {
      setCityStatus({ text: postOfficeErrorMessage(error, '城市保存失败'), error: true });
    } finally {
      setBusy(false);
    }
  };

  const blockMember = async (userId: number) => {
    setBusy(true);
    try {
      await api.block(userId);
      setBlocks(await api.blocks());
      setPrefsStatus({ text: '已加入拒收名单', error: false });
    } catch (error) {
      setPrefsStatus({ text: postOfficeErrorMessage(error, '加入拒收失败'), error: true });
    } finally {
      setBusy(false);
    }
  };

  const unblockMember = async (userId: number) => {
    setBusy(true);
    try {
      await api.unblock(userId);
      setBlocks(await api.blocks());
      setPrefsStatus({ text: '已解除拒收', error: false });
    } catch (error) {
      setPrefsStatus({ text: postOfficeErrorMessage(error, '解除拒收失败'), error: true });
    } finally {
      setBusy(false);
    }
  };

  const restoreTrash = async (id: number) => {
    if (busy) return;
    setBusy(true);
    try {
      await api.restoreTrash(id);
      setFeedback({ text: '信件已恢复到信箱', error: false });
      triggerReload();
      void refreshOverview();
    } catch (error) {
      setFeedback({ text: postOfficeErrorMessage(error, '恢复失败'), error: true });
    } finally {
      setBusy(false);
    }
  };

  const confirmAction = async () => {
    if (!confirmDialog || busy) return;
    setBusy(true);
    try {
      if (confirmDialog.kind === 'delete-letter') {
        await api.deleteLetter(confirmDialog.letter.id);
        setSelectedLetter(null);
        setThread(null);
        setFeedback({
          text: confirmDialog.letter.status === 'draft' ? '草稿已删除' : '信件已移入回收站',
          error: false,
        });
      } else {
        await api.purgeTrash(confirmDialog.letter.id);
        setFeedback({ text: '信件已彻底删除', error: false });
      }
      setConfirmDialog(null);
      triggerReload();
      void refreshOverview();
    } catch (error) {
      setFeedback({ text: postOfficeErrorMessage(error, '删除失败'), error: true });
    } finally {
      setBusy(false);
    }
  };

  return {
    openLetter,
    openThread,
    openRoute,
    updateLetter,
    playLetter,
    enqueueLetter,
    playThread,
    openPreferences,
    toggleNotify,
    saveCity,
    blockMember,
    unblockMember,
    restoreTrash,
    confirmAction,
  };
}
