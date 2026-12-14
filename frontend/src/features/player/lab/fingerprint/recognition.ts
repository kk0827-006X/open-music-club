import { SAMPLE_RATE } from './fingerprint.ts';
import type { FingerprintQuery } from './worker.ts';

export class RecognitionError extends Error {}

export async function recordClip(signal: AbortSignal, started: () => void) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  try {
    signal.throwIfAborted();
    const recorder = new MediaRecorder(stream);
    return await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = [];
      const stop = () => {
        if (recorder.state !== 'inactive') recorder.stop();
      };
      const cancel = () => {
        stop();
        reject(signal.reason);
      };
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => reject(new RecognitionError('录音失败，请检查麦克风。'));
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
      recorder.start();
      started();
      const timer = setTimeout(stop, 10000);
      signal.addEventListener('abort', cancel, { once: true });
      recorder.addEventListener(
        'stop',
        () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
        },
        { once: true },
      );
    });
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}

async function extract(blob: Blob, signal: AbortSignal) {
  if (!blob.size || blob.size > 32 * 1024 * 1024)
    throw new RecognitionError('请选择不超过 32 MB 的非空音频。');
  const bytes = await blob.arrayBuffer();
  signal.throwIfAborted();
  const audio = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(bytes);
  signal.throwIfAborted();
  if (audio.duration < 3) throw new RecognitionError('音频过短，请选择至少 3 秒的片段。');
  const mono = new Float32Array(Math.min(audio.length, SAMPLE_RATE * 20));
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const channel = audio.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / audio.numberOfChannels;
  }
  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const cleanup = () => {
      signal.removeEventListener('abort', cancel);
      worker.terminate();
    };
    const cancel = () => {
      cleanup();
      reject(new RecognitionError('提取特征失败，请重试。'));
    };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = worker.onmessageerror = cancel;
    worker.onmessage = ({ data }: MessageEvent<FingerprintQuery>) => {
      cleanup();
      if (!data.hashes.length && !data.chroma.data.some(Boolean))
        reject(new RecognitionError('未检测到声音，请换一段音频。'));
      else resolve(JSON.stringify(data));
    };
    try {
      worker.postMessage(mono, [mono.buffer]);
    } catch {
      cancel();
    }
  });
}

async function request(path: string, signal: AbortSignal, init?: RequestInit) {
  const response = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  if (response.status === 429) throw new RecognitionError('识别过于频繁，请稍后再试。');
  if ([401, 403].includes(response.status))
    throw new RecognitionError('登录或安全校验已失效，请刷新后重试。');
  if (!response.ok) throw new RecognitionError('识曲服务暂时不可用。');
  return response.json();
}

export async function library(signal: AbortSignal) {
  const result = await request('/api/fingerprint/library', signal);
  if (!Array.isArray(result.list)) throw new RecognitionError('曲库读取失败');
  return result.list.map((song: { title: string }) => '《' + song.title + '》').join('、');
}

export async function recognize(blob: Blob, signal: AbortSignal) {
  const body = await extract(blob, signal);
  const { csrfToken } = await request('/api/security/csrf-token', signal);
  if (!csrfToken) throw new RecognitionError('登录已失效，请重新登录。');
  const result = await request('/api/fingerprint/match', signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body,
  });
  if (result.success !== true || typeof result.accepted !== 'boolean')
    throw new RecognitionError('识别结果无效。');
  if (!result.accepted) return '未匹配到库内歌曲，请换一段清晰的音频。';
  const { channel, best } = result;
  const melody = channel === 'melody';
  const seconds = melody ? best.atSec : best.offsetSec;
  return (
    '《' +
    best.title +
    '》 · ' +
    (melody ? '旋律' : '指纹') +
    '匹配 · 约第 ' +
    Math.max(0, seconds) +
    ' 秒'
  );
}
