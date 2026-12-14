import type { TrackReference } from '../../../shared/music';
import { maxSeconds, sampleRate, type Profile } from './profile';
import type { ProfileResult } from './profile-worker';

export class ProfileError extends Error {}
const maxBytes = 32 * 1024 * 1024;
const tooLarge = () => new ProfileError('文件超过 32 MB，无法在浏览器中生成档案。');

export function audioRequest(track: TrackReference, src: string, origin: string) {
  const url = new URL(src, origin);
  if (track.source === 'local') {
    if (
      !/^[1-9]\d*$/.test(track.sourceId) ||
      url.href !== origin + '/api/local/music/' + track.sourceId + '/stream'
    )
      throw new ProfileError('当前歌曲的本地播放地址不可用。');
    return { url, credentials: 'same-origin' as const };
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !(url.hostname === 'music.126.net' || url.hostname.endsWith('.music.126.net'))
  )
    throw new ProfileError('当前歌曲的网易云播放地址不可用。');
  return { url, credentials: 'omit' as const };
}

export async function readAudio(response: Response, signal: AbortSignal) {
  if (!response.ok || !response.body || response.status === 206) {
    await response.body?.cancel();
    throw new ProfileError('无法读取完整音频，请重新播放后再试。');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (Number(response.headers.get('Content-Length')) > maxBytes) throw tooLarge();
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw tooLarge();
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes.buffer;
}

function compute(pcm: Float32Array, signal: AbortSignal) {
  return new Promise<Profile>((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./profile-worker.ts', import.meta.url), { type: 'module' });
    const clean = () => {
      worker.terminate();
      signal.removeEventListener('abort', cancel);
    };
    const cancel = () => {
      clean();
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    const fail = () => {
      clean();
      reject(new ProfileError('档案计算失败，请稍后再试。'));
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<ProfileResult>) => {
      if ('failed' in data) return fail();
      clean();
      resolve(data.profile);
    };
    try {
      worker.postMessage(pcm, [pcm.buffer]);
    } catch {
      fail();
    }
  });
}

export async function readSongSamples(
  track: TrackReference,
  src: string,
  duration: number,
  signal: AbortSignal,
) {
  if (!Number.isFinite(duration) || duration <= 0)
    throw new ProfileError('正在读取时长，请稍后重试。');
  // 浏览器需要先解码整个文件。限制输入，并只把前两分钟单声道采样传给工作线程。
  if (duration > 600) throw new ProfileError('曲目超过 10 分钟，为控制内存占用仅提供实时频谱。');
  const { url, credentials } = audioRequest(track, src, location.origin);
  const deadline = signal;
  const response = await fetch(url, {
    signal: deadline,
    credentials,
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  });
  const buffer = await readAudio(response, deadline);
  deadline.throwIfAborted();
  const audio = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(buffer);
  deadline.throwIfAborted();
  const pcm = new Float32Array(Math.min(audio.length, maxSeconds * sampleRate));
  for (let i = 0; i < audio.numberOfChannels; i++) {
    const channel = audio.getChannelData(i);
    for (let j = 0; j < pcm.length; j++) pcm[j] += channel[j] / audio.numberOfChannels;
  }
  return { pcm, sampleRate };
}

export async function generateProfile(
  track: TrackReference,
  src: string,
  duration: number,
  signal: AbortSignal,
) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(45000)]);
  const { pcm } = await readSongSamples(track, src, duration, deadline);
  return compute(pcm, deadline);
}
