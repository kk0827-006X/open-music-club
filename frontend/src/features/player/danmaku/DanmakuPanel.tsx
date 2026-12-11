import { useEffect, useId, useRef, useState } from 'react';
import {
  DanmakuClientError,
  safeDanmakuMediaUrl,
  type DanmakuClient,
  type DanmakuDraft,
  type DanmakuKind,
  type DanmakuMessage,
} from '../../../services/music/danmaku.ts';
import { formatDurationMs } from '../../../shared/format.ts';
import type { TrackReference } from '../../../shared/music.ts';
import { IconButton } from '../../../shared/react/ui.tsx';
import { useDanmakuRecorder } from './useDanmakuRecorder.ts';

const MAX_CHARACTERS = 60;
const filesByKind = {
  image: {
    mime: ['image/jpeg', 'image/png', 'image/webp'],
    extension: /\.(?:jpe?g|png|webp)$/i,
    max: 5 * 1024 * 1024,
    hint: '仅支持 JPEG、PNG、WebP，最大 5 MB。',
  },
  voice: {
    mime: ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'],
    extension: /\.wav$/i,
    max: 11_585_536,
    hint: '仅支持不超过 60 秒的 WAV。',
  },
};
export const kindLabels: Record<DanmakuKind, string> = {
  text: '文字',
  image: '图片',
  voice: '语音',
};

interface PanelProps {
  id: string;
  client: DanmakuClient;
  track: TrackReference;
  positionMs: number;
  messages: DanmakuMessage[];
  loadFailed: boolean;
  onPublish: (message: DanmakuMessage) => void;
  onRemove: (id: number) => void;
}

function readableError(error: unknown, fallback: string) {
  return error instanceof DanmakuClientError ? error.message : fallback;
}

function VoiceMessage({ message, url }: { message: DanmakuMessage; url: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const element = audio.current;
    return () => {
      if (element && !element.paused) element.pause();
    };
  }, []);
  return (
    <audio
      ref={audio}
      data-player-dm-audio={message.id}
      src={url}
      preload="none"
      controls
      aria-label={`播放 ${message.nickname} 的语音弹幕`}
    />
  );
}

function MessageList({
  messages,
  pending,
  onRemove,
}: Pick<PanelProps, 'messages' | 'onRemove'> & { pending: boolean }) {
  if (!messages.length) return <p className="player-danmaku-empty">这段还没有弹幕。</p>;
  return (
    <ul className="player-danmaku-messages" data-player-dm-messages>
      {messages.map((message) => {
        const mediaUrl = safeDanmakuMediaUrl(message.mediaUrl, message.id);
        return (
          <li key={message.id} data-player-dm-message={message.id}>
            <span className="player-danmaku-message-meta">
              <time>{formatDurationMs(message.positionMs)}</time>
              <span>{message.nickname}</span>
            </span>
            <div className="player-danmaku-message-body">
              {message.kind === 'image' && mediaUrl && (
                <img src={mediaUrl} alt="图片弹幕" loading="lazy" />
              )}
              {message.kind === 'voice' && mediaUrl && (
                <VoiceMessage message={message} url={mediaUrl} />
              )}
              {message.content && <span>{message.content}</span>}
            </div>
            {message.mine && (
              <IconButton
                icon="close"
                aria-label={`撤回 ${formatDurationMs(message.positionMs)} 的弹幕`}
                data-player-dm-delete={message.id}
                disabled={pending}
                onClick={() => onRemove(message.id)}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function DanmakuPanel({
  id,
  client,
  track,
  positionMs,
  messages,
  loadFailed,
  onPublish,
  onRemove,
}: PanelProps) {
  const [kind, setKind] = useState<DanmakuKind>('text');
  const [content, setContent] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const formId = useId();
  const recorder = useDanmakuRecorder();
  const attached = kind === 'voice' ? (recorder.file ?? file) : file;
  const canSend =
    !pending &&
    !recorder.pending &&
    !recorder.recording &&
    (kind === 'text' ? Boolean(content.trim()) : Boolean(attached));
  useEffect(() => () => operation.current?.abort(), []);

  function clearAttachment() {
    setFile(null);
    recorder.clear();
    if (fileInput.current) fileInput.current.value = '';
  }

  function attach(next: File | null) {
    clearAttachment();
    setStatus('');
    if (kind === 'text' || !next) return;
    const { extension, mime, max, hint } = filesByKind[kind];
    if (!extension.test(next.name) || (next.type && !mime.includes(next.type)) || next.size > max) {
      setStatus(hint);
      return;
    }
    setFile(next);
  }

  async function run(action: (signal: AbortSignal) => Promise<void>, fallback: string) {
    if (operation.current) return;
    const request = new AbortController();
    operation.current = request;
    setPending(true);
    setStatus('');
    try {
      await action(request.signal);
    } catch (error) {
      if (!request.signal.aborted) setStatus(readableError(error, fallback));
    } finally {
      if (!request.signal.aborted) setPending(false);
      operation.current = null;
    }
  }

  function send() {
    if (!canSend) return;
    const text = content.trim();
    if ([...text].length > MAX_CHARACTERS) {
      setStatus(`文字最多 ${MAX_CHARACTERS} 个字符。`);
      return;
    }
    const fields = { ...track, positionMs, content: text };
    const draft: DanmakuDraft | null =
      kind === 'text' ? { ...fields, kind } : attached ? { ...fields, kind, file: attached } : null;
    if (!draft) return;
    void run(async (signal) => {
      const message = await client.send(draft, signal);
      if (signal.aborted) return;
      onPublish(message);
      clearAttachment();
      setContent('');
      setStatus('弹幕已发送。');
    }, '发送失败，请稍后重试。');
  }

  function remove(messageId: number) {
    void run(async (signal) => {
      await client.remove(messageId, signal);
      if (signal.aborted) return;
      onRemove(messageId);
      setStatus('弹幕已撤回。');
    }, '撤回失败，请稍后重试。');
  }

  return (
    <div className="player-danmaku-panel" id={id} aria-label="当前进度附近的弹幕">
      {loadFailed && (
        <p className="player-danmaku-empty" role="status">
          暂时无法读取弹幕，稍后会自动重试。
        </p>
      )}
      <MessageList messages={messages} pending={pending} onRemove={remove} />
      <form
        className="player-danmaku-form"
        aria-label="发送弹幕"
        data-player-dm-form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <div className="player-danmaku-fields">
          <label htmlFor={`${formId}-kind`}>类型</label>
          <select
            id={`${formId}-kind`}
            data-player-dm-kind
            value={kind}
            disabled={pending || recorder.recording || recorder.pending}
            onChange={(event) => {
              setKind(event.currentTarget.value as DanmakuKind);
              clearAttachment();
              setStatus('');
            }}
          >
            <option value="text">文字</option>
            <option value="image">图片</option>
            <option value="voice">语音</option>
          </select>
          <label className="sr-only" htmlFor={`${formId}-content`}>
            {kind === 'text' ? '弹幕文字' : '媒体说明（可选）'}
          </label>
          <input
            id={`${formId}-content`}
            data-player-dm-content
            placeholder={kind === 'text' ? '说说这一刻' : '添加说明（可选）'}
            value={content}
            maxLength={MAX_CHARACTERS * 2}
            disabled={pending}
            onChange={(event) => setContent(event.currentTarget.value)}
          />
          <button type="submit" data-player-dm-send disabled={!canSend}>
            发送
          </button>
        </div>
        {kind !== 'text' && (
          <div className="player-danmaku-attachments">
            <label htmlFor={`${formId}-file`}>{kind === 'image' ? '选择图片' : '选择 WAV'}</label>
            <input
              id={`${formId}-file`}
              ref={fileInput}
              data-player-dm-file
              type="file"
              accept={kind === 'image' ? 'image/jpeg,image/png,image/webp' : '.wav,audio/wav'}
              disabled={pending || recorder.recording || recorder.pending}
              onChange={(event) => attach(event.currentTarget.files?.item(0) ?? null)}
            />
            {kind === 'voice' && (
              <button
                type="button"
                data-player-dm-record
                disabled={pending || recorder.pending}
                onClick={() => {
                  if (recorder.recording) {
                    recorder.stop();
                  } else {
                    clearAttachment();
                    setStatus('');
                    void recorder.start();
                  }
                }}
              >
                {recorder.recording ? '结束录音' : '录音'}
              </button>
            )}
            {attached && (
              <span className="player-danmaku-selected" data-player-dm-selected>
                <span>{attached.name}</span>
                <IconButton
                  icon="close"
                  aria-label="移除所选文件"
                  disabled={pending}
                  onClick={clearAttachment}
                />
              </span>
            )}
          </div>
        )}
        <p role="status" className="player-danmaku-status" data-player-dm-status>
          {recorder.error || status}
        </p>
      </form>
    </div>
  );
}
