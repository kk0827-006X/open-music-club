import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { IconButton } from '../../shared/react/ui.tsx';
import {
  NOTE_MAX_LENGTH,
  postOfficeErrorMessage,
  validateCompose,
  type LetterInput,
  type PostLetter,
  type PostMember,
  type PostOfficeClient,
} from '../../services/post-office.ts';
import { AttachmentField, type AttachmentItem } from './AttachmentField.tsx';
import { parseInitialTrack, TrackPicker, type SelectedTrack } from './TrackPicker.tsx';
import type { ComposeInitial } from './types.ts';

export function ComposeView({
  client,
  members,
  selfId,
  senderName,
  initial,
  openFriends,
  onSent,
  onCancel,
}: {
  client: PostOfficeClient;
  members: PostMember[];
  selfId: number;
  senderName: string;
  initial: ComposeInitial;
  openFriends?: () => void;
  onSent: (letter: PostLetter) => void;
  onCancel: () => void;
}) {
  const editing = Boolean(initial.draftId);
  const eligible = members.filter((member) => !member.blocked);
  const [recipientId, setRecipientId] = useState<string>(() =>
    initial.recipientId ? String(initial.recipientId) : '',
  );
  const [track, setTrack] = useState<SelectedTrack | null>(() =>
    parseInitialTrack(initial.trackKey, initial.trackTitle, initial.trackArtist),
  );
  const [note, setNote] = useState(initial.note ?? '');
  const [attachments, setAttachments] = useState<AttachmentItem[]>(() =>
    (initial.attachments ?? []).map((item) => ({ ...item, pending: false })),
  );
  const [operation, setOperation] = useState<'upload' | 'submit' | null>(null);
  const [feedback, setFeedback] = useState({ text: '', error: false });
  const [attachmentStatus, setAttachmentStatus] = useState({ text: '', error: false });

  const attachmentsRef = useRef(attachments);
  const operationRef = useRef(operation);
  const disposedRef = useRef(false);
  const clientRef = useRef(client);
  attachmentsRef.current = attachments;
  operationRef.current = operation;
  clientRef.current = client;

  const removePending = (id: number) => {
    void clientRef.current.removeAttachment(id).catch(() => undefined);
  };

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      if (operationRef.current !== 'submit') {
        for (const item of attachmentsRef.current) {
          if (item.pending) removePending(item.id);
        }
      }
    };
  }, []);

  const busy = operation !== null;
  const noteLength = [...note].length;

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length || operationRef.current || disposedRef.current) return;
    const incoming = [...files];
    if (attachmentsRef.current.length + incoming.length > 3) {
      setAttachmentStatus({ text: '一封信最多附 3 个文件', error: true });
      return;
    }
    if (incoming.some((file) => file.size > 5 * 1024 * 1024)) {
      setAttachmentStatus({ text: '单个文件不能超过 5MB', error: true });
      return;
    }
    const total =
      attachmentsRef.current.reduce((sum, item) => sum + item.size, 0) +
      incoming.reduce((sum, file) => sum + file.size, 0);
    if (total > 10 * 1024 * 1024) {
      setAttachmentStatus({ text: '附件合计不能超过 10MB', error: true });
      return;
    }
    setOperation('upload');
    setAttachmentStatus({ text: '正在上传附件…', error: false });
    try {
      const uploaded = await client.uploadAttachments(incoming);
      if (disposedRef.current) {
        for (const item of uploaded) removePending(item.id);
        return;
      }
      setAttachments((previous) => [
        ...previous,
        ...uploaded.map((item) => ({ ...item, pending: true })),
      ]);
      setAttachmentStatus({ text: `已上传 ${uploaded.length} 个附件`, error: false });
    } catch (error) {
      if (!disposedRef.current) {
        setAttachmentStatus({
          text: postOfficeErrorMessage(error, '上传失败，请重试'),
          error: true,
        });
      }
    } finally {
      if (!disposedRef.current) setOperation(null);
    }
  };

  const handleRemoveAttachment = (item: AttachmentItem) => {
    if (busy) return;
    setAttachments((previous) => previous.filter((entry) => entry.id !== item.id));
    setAttachmentStatus({
      text: item.pending ? '已移除附件' : '保存草稿或寄出后会一并移除',
      error: false,
    });
    if (item.pending) removePending(item.id);
  };

  const submit = async (mode: 'draft' | 'send') => {
    if (operationRef.current || disposedRef.current) return;
    const targetId = Number(recipientId) || null;
    const validation = validateCompose({
      recipientId: targetId,
      parentId: initial.parentId,
      trackKey: track?.key ?? null,
      note,
      mode,
      scheduled: initial.deliverAt != null,
      deliverAt: initial.deliverAt ?? null,
      isSelf: targetId === selfId,
    });
    if (validation) {
      setFeedback({ text: validation, error: true });
      return;
    }
    setOperation('submit');
    setFeedback({ text: mode === 'send' ? '正在寄出…' : '正在保存草稿…', error: false });
    try {
      const payload: LetterInput = {
        recipientId: targetId || undefined,
        trackKey: track?.key ?? null,
        trackTitle: track?.title ?? null,
        trackArtist: track?.artist ?? null,
        note,
        // 编辑草稿时保留界面中无法编辑的信纸、邮票、匿名和预约设置。
        ...(!initial.draftId ? { stationeryId: 'plain' } : {}),
      };
      if (initial.parentId && !initial.draftId) payload.parentId = initial.parentId;
      if (attachmentsRef.current.length)
        payload.attachmentIds = attachmentsRef.current.map((item) => item.id);
      else if (initial.draftId) payload.attachmentIds = [];

      const letter = initial.draftId
        ? await client.updateLetter(
            initial.draftId,
            mode === 'send' ? { ...payload, send: true } : payload,
          )
        : await client.createLetter({ ...payload, action: mode });

      setAttachments((previous) => previous.map((item) => ({ ...item, pending: false })));
      attachmentsRef.current = attachmentsRef.current.map((item) => ({ ...item, pending: false }));
      if (!disposedRef.current) onSent(letter);
    } catch (error) {
      if (disposedRef.current) {
        for (const item of attachmentsRef.current) {
          if (item.pending) removePending(item.id);
        }
        return;
      }
      setFeedback({
        text: postOfficeErrorMessage(error, '寄信失败，请稍后再试'),
        error: true,
      });
      setOperation(null);
    }
  };

  const openFriendsLink = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!openFriends || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openFriends();
  };

  const missingInitialRecipient =
    Boolean(initial.recipientId) && !eligible.some((member) => member.id === initial.recipientId);

  return (
    <section className="post-compose" data-post-compose aria-label="撰写信件" aria-busy={busy}>
      <header className="post-compose-head">
        <IconButton
          icon="left"
          className="user-back post-back-button"
          data-compose-cancel
          disabled={busy}
          onClick={onCancel}
        >
          <span>返回</span>
        </IconButton>
        <div className="post-compose-actions">
          <button
            type="button"
            className="post-ghost-button"
            data-compose-draft
            disabled={busy}
            onClick={() => void submit('draft')}
          >
            {editing ? '保存草稿' : '存草稿'}
          </button>
          <button
            type="button"
            className="post-primary-button"
            data-compose-send
            disabled={busy}
            onClick={() => void submit('send')}
          >
            {editing ? '寄出这封信' : '寄出'}
          </button>
        </div>
      </header>

      <div className="post-compose-sheet">
        <div className="post-compose-people">
          <label className="post-field">
            <span>
              收信人 <b>*</b>
            </span>
            <select
              data-compose-recipient
              value={recipientId}
              disabled={busy || Boolean(initial.parentId)}
              onChange={(event) => {
                setRecipientId(event.target.value);
                if (feedback.error) setFeedback({ text: '', error: false });
              }}
            >
              <option value="">
                {initial.parentId ? initial.recipientName || '原信寄件人' : '选择一位好友'}
              </option>
              {missingInitialRecipient && initial.recipientId && (
                <option value={String(initial.recipientId)}>
                  {initial.recipientName || '原收件人'}（原收件人）
                </option>
              )}
              {eligible.map((member) => (
                <option key={member.id} value={String(member.id)}>
                  {member.nickname}
                </option>
              ))}
            </select>
            {!initial.parentId && (
              <a
                className="post-inline-link"
                href="/user"
                data-compose-manage-friends
                onClick={openFriendsLink}
              >
                在用户页管理好友
              </a>
            )}
          </label>
          <div className="post-field post-compose-sender">
            <span>寄件人</span>
            <p className="post-sender-value" data-compose-sender>
              {senderName}
            </p>
          </div>
        </div>

        <div className="post-field">
          <span>
            随信歌曲 <b>*</b>
          </span>
          <TrackPicker
            selected={track}
            disabled={busy}
            onSelect={(next) => {
              setTrack(next);
              if (next) setFeedback({ text: '', error: false });
            }}
          />
        </div>

        <label className="post-field">
          <span className="post-field-row">
            <span>内容</span>
            <small className="post-counter" data-compose-counter>
              {noteLength} / {NOTE_MAX_LENGTH}
            </small>
          </span>
          <textarea
            data-compose-note
            rows={7}
            maxLength={NOTE_MAX_LENGTH}
            placeholder="写一句话，随这首歌一起寄出…"
            value={note}
            disabled={busy}
            onChange={(event) => {
              setNote(event.target.value);
              if (feedback.error) setFeedback({ text: '', error: false });
            }}
          />
        </label>

        <AttachmentField
          attachments={attachments}
          busy={busy}
          status={attachmentStatus}
          onSelectFiles={(files) => void handleFiles(files)}
          onRemove={handleRemoveAttachment}
        />

        {feedback.text && (
          <p
            className="post-compose-feedback"
            data-compose-feedback
            data-error={feedback.error}
            role="status"
            aria-live="polite"
          >
            {feedback.text}
          </p>
        )}
      </div>
    </section>
  );
}
