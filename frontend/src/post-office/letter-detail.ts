import type { SearchItem } from '../shared/music.ts';
import {
  postOfficeErrorMessage,
  letterToSong,
  type LetterInput,
  type PostLetter,
  type PostOfficeClient,
} from '../services/post-office.ts';
import { uiIcons } from './compat.ts';
import type { ComposeInitial } from './compose-markup.ts';
import { detailMarkup, threadMarkup } from './page-markup.ts';

export function createLetterDetail({
  detailBox,
  listNote,
  client,
  play,
  enqueue,
  isDisposed,
  renderList,
  setStatus,
  loadOverview,
  afterDelete,
  invalidateCollection,
  openCompose,
}: {
  detailBox: HTMLElement;
  listNote: HTMLElement;
  client: PostOfficeClient;
  play: (song: SearchItem) => Promise<void> | void;
  enqueue: (song: SearchItem) => void;
  isDisposed: () => boolean;
  renderList: () => void;
  setStatus: (element: HTMLElement | null, message: string, error?: boolean) => void;
  loadOverview: () => Promise<void>;
  afterDelete: () => Promise<void>;
  invalidateCollection: () => void;
  openCompose: (draft: ComposeInitial) => Promise<void>;
}) {
  let currentLetter: PostLetter | null = null;
  let currentThread: PostLetter[] | null = null;
  let requestSerial = 0;

  const refreshDetail = () => {
    if (!currentLetter) {
      detailBox.innerHTML = `<div class="post-detail-empty"><span>${uiIcons.mail ?? '✉'}</span><h3>选择一封信</h3><p>左侧点开一封信，阅读短笺、播放随信歌曲，或接着回一封信。</p></div>`;
      return;
    }
    detailBox.innerHTML = currentThread
      ? threadMarkup(currentLetter.rootId, currentThread)
      : detailMarkup(currentLetter);
  };

  const openLetter = async (letterId: number) => {
    const serial = ++requestSerial;
    try {
      let letter = await client.letter(letterId);
      if (isDisposed() || serial !== requestSerial) return;
      let stampsGained: string[] = [];
      if (letter.permissions.read) {
        const result = await client.markRead(letter.id);
        letter = result.letter;
        stampsGained = result.stampsGained;
        await loadOverview();
        invalidateCollection();
      }
      if (isDisposed() || serial !== requestSerial) return;
      currentLetter = letter;
      currentThread = null;
      renderList();
      refreshDetail();
      if (stampsGained.length) {
        setStatus(
          detailBox.querySelector<HTMLElement>('[data-detail-status]'),
          `读信后获得邮票：${stampsGained.join('、')}`,
        );
      }
    } catch (error) {
      setStatus(listNote, postOfficeErrorMessage(error, '信件读取失败'), true);
    }
  };

  const openThread = async (rootId: number) => {
    const serial = ++requestSerial;
    try {
      const thread = await client.thread(rootId);
      if (isDisposed() || serial !== requestSerial) return;
      currentLetter = thread.letters[0] ?? currentLetter;
      currentThread = thread.letters;
      refreshDetail();
    } catch (error) {
      setStatus(
        detailBox.querySelector('[data-detail-status]'),
        postOfficeErrorMessage(error, '长卷读取失败'),
        true,
      );
    }
  };

  const playSong = async (song: SearchItem | null) => {
    if (!song) return;
    try {
      await play(song);
      setStatus(detailBox.querySelector('[data-detail-status]') as HTMLElement | null, '正在播放');
    } catch (error) {
      setStatus(
        detailBox.querySelector('[data-detail-status]') as HTMLElement | null,
        postOfficeErrorMessage(error, '歌曲暂不可播放'),
        true,
      );
    }
  };

  const enqueueSong = (song: SearchItem | null) => {
    if (!song) return;
    enqueue(song);
    setStatus(
      detailBox.querySelector('[data-detail-status]') as HTMLElement | null,
      '已加入播放队列',
    );
  };

  const handleDetailAction = async (target: Element) => {
    const letter = currentLetter;
    if (!letter) return;
    const playButton = target.closest<HTMLElement>('[data-detail-play]');
    if (playButton) {
      const id = Number(playButton.dataset.detailPlay);
      const source = currentThread?.find((item) => item.id === id) ?? letter;
      await playSong(letterToSong(source));
      return;
    }
    const enqueueButton = target.closest<HTMLElement>('[data-detail-enqueue]');
    if (enqueueButton) {
      const id = Number(enqueueButton.dataset.detailEnqueue);
      const source = currentThread?.find((item) => item.id === id) ?? letter;
      enqueueSong(letterToSong(source));
      return;
    }
    if (target.closest('[data-detail-reply]')) {
      void openCompose({
        parentId: letter.id,
        recipientId: letter.sender.id ?? undefined,
        recipientName: letter.sender.nickname,
        trackKey: letter.track?.key ?? null,
        trackTitle: letter.track?.title ?? null,
        trackArtist: letter.track?.artist ?? null,
      });
      return;
    }
    const threadButton = target.closest<HTMLElement>('[data-detail-thread]');
    if (threadButton) {
      await openThread(Number(threadButton.dataset.detailThread));
      return;
    }
    if (target.closest('[data-detail-back]')) {
      clear();
      renderList();
      return;
    }
    if (target.closest('[data-thread-back]')) {
      currentThread = null;
      refreshDetail();
      return;
    }
    const threadLetter = target.closest<HTMLElement>('[data-thread-letter]');
    if (threadLetter) {
      const found = currentThread?.find(
        (item) => item.id === Number(threadLetter.dataset.threadLetter),
      );
      if (found) {
        currentLetter = found;
        currentThread = null;
        renderList();
        refreshDetail();
      }
      return;
    }
    const playAll = target.closest<HTMLElement>('[data-thread-play-all]');
    if (playAll) {
      // 整卷连听：只把可播放的歌曲按时间顺序交给同一队列，失效曲目自动跳过。
      const playable = (currentThread ?? [])
        .filter((item) => item.track?.playable)
        .map(letterToSong)
        .filter((song): song is SearchItem => Boolean(song));
      playable.slice(1).forEach((song) => enqueue(song));
      const status = detailBox.querySelector<HTMLElement>('[data-thread-status]');
      if (playable.length) {
        setStatus(status, `按顺序播放 ${playable.length} 首可播放歌曲。`);
        await playSong(playable[0]);
      } else {
        setStatus(status, '这一卷里没有可播放的歌曲，正文仍可阅读。', true);
      }
      return;
    }
    if (target.closest('[data-detail-edit]')) {
      void openCompose({
        draftId: letter.id,
        recipientId: letter.recipient.id ?? undefined,
        parentId: letter.parentId ?? undefined,
        trackKey: letter.track?.key ?? null,
        trackTitle: letter.track?.title ?? null,
        trackArtist: letter.track?.artist ?? null,
        note: letter.note,
        stationeryId: letter.stationery?.id ?? null,
        stampId: letter.stamp?.id ?? null,
        anonymous: letter.sender.anonymous,
        deliverAt: letter.deliverAt,
        attachments: letter.attachments ?? [],
        recipientName: letter.recipient.nickname,
      });
      return;
    }
    if (target.closest('[data-detail-withdraw]')) {
      await updateLetter(letter.id, { withdraw: true }, '撤回失败');
      return;
    }
    if (target.closest('[data-detail-reschedule]')) {
      const input = detailBox.querySelector<HTMLInputElement>('[data-detail-deliver]');
      const value = input?.value ? new Date(input.value).getTime() : NaN;
      if (!Number.isFinite(value)) {
        setStatus(detailBox.querySelector('[data-detail-status]'), '请选择新的送达时间', true);
        return;
      }
      await updateLetter(letter.id, { deliverAt: value }, '改期失败');
      return;
    }
    if (target.closest('[data-detail-publish-sender]')) {
      await updateLetter(
        letter.id,
        { pubSenderOk: !letter.published.senderOk },
        '上墙同意更新失败',
      );
      return;
    }
    if (target.closest('[data-detail-publish-recipient]')) {
      await updateLetter(
        letter.id,
        { pubRecipientOk: !letter.published.recipientOk },
        '上墙同意更新失败',
      );
      return;
    }
    const deleteButton = target.closest<HTMLElement>('[data-detail-delete]');
    if (deleteButton) {
      const isDraft = letter.status === 'draft';
      if (
        !window.confirm(
          isDraft ? '删除这份草稿？此操作不可撤销。' : '把来信移入回收站？30 天内可以恢复。',
        )
      )
        return;
      try {
        await client.deleteLetter(letter.id);
        clear();
        await afterDelete();
      } catch (error) {
        setStatus(
          detailBox.querySelector<HTMLElement>('[data-detail-status]'),
          postOfficeErrorMessage(error, '删除失败'),
          true,
        );
      }
    }
  };

  function clear() {
    requestSerial += 1;
    currentLetter = null;
    currentThread = null;
    refreshDetail();
  }

  async function updateLetter(id: number, changes: LetterInput, failureText: string) {
    const serial = requestSerial;
    try {
      const updated = await client.updateLetter(id, changes);
      if (isDisposed() || requestSerial !== serial) return;
      currentLetter = updated;
      refreshDetail();
    } catch (error) {
      if (isDisposed() || requestSerial !== serial) return;
      setStatus(
        detailBox.querySelector('[data-detail-status]'),
        postOfficeErrorMessage(error, failureText),
        true,
      );
    }
  }

  return {
    get selection() {
      return currentLetter;
    },
    clear,
    open: openLetter,
    handle: handleDetailAction,
  };
}
