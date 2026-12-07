// 撰写与寄递：双源选歌器、短笺、信纸/邮票、匿名、定时投递与草稿。
// 该视图只产出信件字段，播放动作由工作区注入，不创建第二套播放器。
import { escapeHtml } from './compat.ts';
import {
  postOfficeErrorMessage,
  NOTE_MAX_LENGTH,
  scheduleBounds,
  toDateTimeLocal,
  validateCompose,
  type LetterInput,
  type PostCollection,
  type PostLetter,
  type PostMember,
  type PostOfficeClient,
} from '../services/post-office.ts';
import { createComposeMarkup, type ComposeInitial } from './compose-markup.ts';
import { mountTrackPicker } from './track-picker.ts';

export type { ComposeInitial } from './compose-markup.ts';

export function mountCompose(
  host: HTMLElement,
  options: {
    client: PostOfficeClient;
    members: PostMember[];
    collection: PostCollection;
    selfId: number;
    initial?: ComposeInitial;
    openFriends?: () => void;
    onSent(letter: PostLetter): void;
    onCancel(): void;
  },
) {
  const initial = options.initial || {};
  host.innerHTML = createComposeMarkup({
    members: options.members,
    collection: options.collection,
    initial,
    selfId: options.selfId,
  });
  const root = host.querySelector<HTMLElement>('[data-post-compose]')!;
  const recipient = root.querySelector<HTMLSelectElement>('[data-compose-recipient]')!;
  const note = root.querySelector<HTMLTextAreaElement>('[data-compose-note]')!;
  const counter = root.querySelector<HTMLElement>('[data-compose-counter]')!;
  const feedback = root.querySelector<HTMLElement>('[data-compose-feedback]')!;
  const schedule = root.querySelector<HTMLInputElement>('[data-compose-schedule]')!;
  const deliverAtInput = root.querySelector<HTMLInputElement>('[data-compose-deliver]')!;
  const anonymous = root.querySelector<HTMLInputElement>('[data-compose-anonymous]')!;
  const publish = root.querySelector<HTMLInputElement>('[data-compose-publish]')!;
  const draftButton = root.querySelector<HTMLButtonElement>('[data-compose-draft]')!;
  const sendButton = root.querySelector<HTMLButtonElement>('[data-compose-send]')!;
  const attachmentList = root.querySelector<HTMLElement>('[data-compose-attachments]')!;
  const fileInput = root.querySelector<HTMLInputElement>('[data-compose-files]')!;
  const attachmentStatus = root.querySelector<HTMLElement>('[data-compose-attachment-status]')!;
  const controller = new AbortController();
  const { signal } = controller;
  root.querySelector('[data-compose-manage-friends]')?.addEventListener(
    'click',
    (event) => {
      if (
        !options.openFriends ||
        (event instanceof window.MouseEvent &&
          (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey))
      )
        return;
      event.preventDefault();
      options.openFriends();
    },
    { signal },
  );
  const bounds = scheduleBounds();
  deliverAtInput.min = bounds.min;
  deliverAtInput.max = bounds.max;

  let operation: 'upload' | 'submit' | null = null;
  let disposed = false;
  // pending=true 表示刚上传、尚未绑定到信；编辑草稿时带回的附件直接随信件保存。
  let attachments: {
    id: number;
    name: string;
    kind: 'image' | 'file';
    size: number;
    url: string;
    pending?: boolean;
  }[] = (initial.attachments || []).map((item) => ({ ...item, pending: false }));

  const formatSize = (bytes: number) =>
    bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;

  const renderAttachments = () => {
    attachmentList.innerHTML = attachments
      .map(
        (item) => `<div class="post-attachment-chip" data-attachment-id="${item.id}">
      ${
        item.kind === 'image'
          ? `<img src="${item.url}" alt="${escapeHtml(item.name)}" loading="lazy" />`
          : '<span class="post-attachment-icon" aria-hidden="true">▤</span>'
      }
      <span class="post-attachment-copy"><strong>${escapeHtml(item.name)}</strong><small>${formatSize(item.size)}</small></span>
      <button type="button" data-compose-remove-attachment="${item.id}" aria-label="移除 ${escapeHtml(item.name)}">×</button>
    </div>`,
      )
      .join('');
    if (!attachments.length)
      attachmentList.innerHTML = '<p class="post-attachment-empty">还没有添加附件。</p>';
  };

  const setAttachmentStatus = (message: string, error = false) => {
    attachmentStatus.textContent = message;
    attachmentStatus.dataset.error = String(error);
  };

  renderAttachments();

  const updateCounter = () => {
    counter.textContent = `${[...note.value].length} / ${NOTE_MAX_LENGTH}`;
  };

  const setFeedback = (message: string, error = false) => {
    feedback.textContent = message;
    feedback.dataset.error = String(error);
  };

  const tracks = mountTrackPicker(root, initial, signal, () => setFeedback('已选好随信歌曲。'));

  const applyScheduleState = () => {
    const self = Number(recipient.value) === options.selfId;
    if (self) schedule.checked = true;
    schedule.disabled = self;
    deliverAtInput.disabled = !schedule.checked;
    if (schedule.checked && !deliverAtInput.value) {
      deliverAtInput.value = toDateTimeLocal(Date.now() + 60 * 60 * 1000);
    }
  };

  const buildPayload = (): LetterInput => {
    const deliverAt =
      schedule.checked && deliverAtInput.value ? new Date(deliverAtInput.value).getTime() : null;
    const payload: LetterInput = {
      recipientId: Number(recipient.value) || undefined,
      trackKey: tracks.selected?.key ?? null,
      trackTitle: tracks.selected?.title ?? null,
      trackArtist: tracks.selected?.artist ?? null,
      note: note.value,
      stationeryId:
        root.querySelector<HTMLInputElement>('input[name="post-stationery"]:checked')?.value ||
        'plain',
      stampId:
        root.querySelector<HTMLInputElement>('input[name="post-stamp"]:checked')?.value || null,
      anonymous: anonymous.checked,
      deliverAt,
    };
    if (initial.parentId && !initial.draftId) payload.parentId = initial.parentId;
    if (attachments.length) payload.attachmentIds = attachments.map((item) => item.id);
    else if (initial.draftId) payload.attachmentIds = [];
    return payload;
  };

  const uploadFiles = async (files: FileList | null) => {
    if (!files?.length || operation || disposed) return;
    const incoming = [...files];
    if (attachments.length + incoming.length > 3) {
      setAttachmentStatus('一封信最多附 3 个文件', true);
      fileInput.value = '';
      return;
    }
    if (incoming.some((file) => file.size > 5 * 1024 * 1024)) {
      setAttachmentStatus('单个文件不能超过 5MB', true);
      fileInput.value = '';
      return;
    }
    const total =
      attachments.reduce((sum, item) => sum + item.size, 0) +
      incoming.reduce((sum, file) => sum + file.size, 0);
    if (total > 10 * 1024 * 1024) {
      setAttachmentStatus('附件合计不能超过 10MB', true);
      fileInput.value = '';
      return;
    }
    setOperation('upload');
    setAttachmentStatus('正在上传…');
    try {
      const uploaded = await options.client.uploadAttachments(incoming);
      if (disposed) {
        for (const item of uploaded) removePending(item.id);
        return;
      }
      attachments = [...attachments, ...uploaded.map((item) => ({ ...item, pending: true }))];
      renderAttachments();
      setAttachmentStatus(`已上传 ${uploaded.length} 个附件`);
    } catch (error) {
      if (!disposed) setAttachmentStatus(postOfficeErrorMessage(error, '上传失败，请重试'), true);
    } finally {
      if (!disposed) {
        fileInput.value = '';
        setOperation(null);
      }
    }
  };

  fileInput.addEventListener(
    'change',
    () => {
      void uploadFiles(fileInput.files);
    },
    { signal },
  );

  const setOperation = (next: typeof operation) => {
    operation = next;
    const busy = next !== null;
    draftButton.disabled = busy;
    sendButton.disabled = busy;
    fileInput.disabled = busy;
    root.setAttribute('aria-busy', String(busy));
  };

  function removePending(id: number) {
    // 该接口只删除当前成员仍未绑定到信件的附件。
    void options.client.removeAttachment(id).catch(() => undefined);
  }

  function cleanupPending() {
    for (const item of attachments) if (item.pending) removePending(item.id);
  }

  const submit = async (mode: 'draft' | 'send') => {
    if (operation || disposed) return;
    const recipientId = Number(recipient.value) || null;
    const validation = validateCompose({
      recipientId,
      parentId: initial.parentId,
      trackKey: tracks.selected?.key ?? null,
      note: note.value,
      mode,
      scheduled: schedule.checked,
      deliverAt:
        schedule.checked && deliverAtInput.value ? new Date(deliverAtInput.value).getTime() : null,
      isSelf: recipientId === options.selfId,
    });
    if (validation) {
      setFeedback(validation, true);
      return;
    }
    setOperation('submit');
    const publishAfterSend = mode === 'send' && publish.checked;
    setFeedback(mode === 'send' ? '正在封装这封信…' : '正在保存草稿…');
    try {
      const payload = buildPayload();
      let letter;
      if (initial.draftId) {
        letter = await options.client.updateLetter(
          initial.draftId,
          mode === 'send' ? { ...payload, send: true } : payload,
        );
      } else {
        letter = await options.client.createLetter({ ...payload, action: mode });
      }
      // 服务端已原子绑定本次提交的附件，销毁表单时不应再尝试清理。
      attachments = attachments.map((item) => ({ ...item, pending: false }));
      if (publishAfterSend) {
        try {
          letter = await options.client.updateLetter(letter.id, { pubSenderOk: true });
        } catch {
          // 上墙同意是附加动作，失败不改变“已寄出”的结果。
        }
      }
      if (!disposed) options.onSent(letter);
    } catch (error) {
      if (disposed) {
        cleanupPending();
        return;
      }
      setFeedback(postOfficeErrorMessage(error, '寄信失败，请稍后再试'), true);
      setOperation(null);
    }
  };

  root.addEventListener(
    'click',
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const removeButton = target
        ? target.closest<HTMLElement>('[data-compose-remove-attachment]')
        : null;
      if (removeButton) {
        if (operation) return;
        const id = Number(removeButton.dataset.composeRemoveAttachment);
        const item = attachments.find((entry) => entry.id === id);
        attachments = attachments.filter((entry) => entry.id !== id);
        renderAttachments();
        setAttachmentStatus(item?.pending ? '已移除这个附件' : '保存草稿后会一并移除');
        if (item?.pending) removePending(id);
        return;
      }
      if (!target) return;
      if (target.closest('[data-compose-cancel]')) {
        options.onCancel();
        return;
      }
      if (target.closest('[data-compose-draft]')) {
        void submit('draft');
        return;
      }
      if (target.closest('[data-compose-send]')) {
        void submit('send');
        return;
      }
    },
    { signal },
  );

  recipient.addEventListener('change', applyScheduleState, { signal });
  schedule.addEventListener('change', applyScheduleState, { signal });
  note.addEventListener(
    'input',
    () => {
      updateCounter();
      if (feedback.dataset.error === 'true') setFeedback('');
    },
    { signal },
  );

  applyScheduleState();
  updateCounter();

  return {
    element: root,
    focus: () => recipient.focus(),
    replaceMembers(members: PostMember[]) {
      if (disposed || initial.parentId) return;
      const selectedId = recipient.value;
      const eligible = members.filter((member) => !member.blocked);
      const placeholder = new window.Option('选择一位好友', '');
      const recipients = eligible.map(
        ({ id, nickname }) => new window.Option(nickname, String(id)),
      );
      const selfId = String(options.selfId);
      recipient.replaceChildren(
        placeholder,
        ...recipients,
        new window.Option('寄给未来的自己（时光信）', selfId),
      );
      recipient.value =
        selectedId === selfId || eligible.some(({ id }) => String(id) === selectedId)
          ? selectedId
          : '';
      applyScheduleState();
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      controller.abort();
      // 提交中的附件会在服务器确认失败后清理，避免与绑定操作争抢。
      if (operation !== 'submit') cleanupPending();
      host.replaceChildren();
    },
  };
}
