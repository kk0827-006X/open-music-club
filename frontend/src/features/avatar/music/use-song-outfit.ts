import { useEffect, useRef, useState } from 'react';
import type { MusicItem } from '../../../shared/music.ts';
import { catalog, slots, type AvatarConfig, type Slot } from '../model.ts';

type Source = { track: MusicItem; src: string; duration: number };
type Samples = { pcm: Float32Array; sampleRate: number };
type Result = {
  avatar: Omit<AvatarConfig, 'head'>;
  label: string;
  features: Record<string, number>;
  bpm: number;
  probabilities: { id: string; name: string; probability: number }[];
  fallback: boolean;
  decisions: {
    key: 'top' | 'bottom' | 'shoes' | 'accessory' | 'hair' | 'theme';
    slot: string;
    value: string;
    why: string;
  }[];
};
export type SongAnalysis = Result & {
  config: AvatarConfig;
  title: string;
  locks: Slot[];
  keepTheme: boolean;
};
export interface SongInput {
  player: {
    analysisSource(): Source | null;
    subscribe(listener: () => void): () => void;
  };
  read(track: MusicItem, src: string, duration: number, signal: AbortSignal): Promise<Samples>;
}

export function applyMusicOutfit(
  config: AvatarConfig,
  avatar: Result['avatar'],
  locks: Slot[],
  keepTheme: boolean,
) {
  const next = { ...config };
  for (const slot of slots) {
    if (
      slot !== 'head' &&
      !locks.includes(slot) &&
      catalog.parts[slot].some((part) => part.id === avatar[slot])
    )
      next[slot] = avatar[slot];
  }
  if (!locks.includes('head')) {
    if (catalog.hair.some((item) => item.id === avatar.hair)) next.hair = avatar.hair;
    if (catalog.skins.some((item) => item.id === avatar.skin)) next.skin = avatar.skin;
  }
  if (!keepTheme && catalog.themes.some((item) => item.id === avatar.theme))
    next.theme = avatar.theme;
  return next;
}

function generate(samples: Samples, signal: AbortSignal) {
  return new Promise<Result>((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    const finish = (result?: Result) => {
      worker.terminate();
      signal.removeEventListener('abort', abort);
      if (result) resolve(result);
      else reject(new Error('无法生成穿搭'));
    };
    const abort = () => finish();
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = worker.onmessageerror = abort;
    worker.onmessage = ({ data }) => finish(data);
    try {
      worker.postMessage(samples, [samples.pcm.buffer]);
    } catch {
      finish();
    }
  });
}

export function useSongOutfit(
  input: SongInput | undefined,
  apply: (result: Result, title: string) => void,
) {
  const request = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(
    () => () => {
      request.current?.abort();
    },
    [input?.player],
  );

  async function run() {
    if (!input || request.current) return;
    const { player, read } = input;
    const source = player.analysisSource();
    if (!source) {
      setError('请先在播放器中播放一首歌。');
      return;
    }
    const { track, src, duration } = source;
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]);
    const check = () => {
      const current = player.analysisSource();
      if (current?.track !== track || current.src !== src) controller.abort();
    };
    const unsubscribe = player.subscribe(check);
    setError('');
    setPending(true);
    try {
      const samples = await read(track, src, duration, signal);
      const result = await generate(samples, signal);
      check();
      signal.throwIfAborted();
      apply(result, track.title);
    } catch {
      if (!controller.signal.aborted)
        setError(
          track.source === 'netease'
            ? '无法分析这首网易云歌曲，请换一首可读取的歌曲。'
            : '无法分析当前歌曲，请选择 32 MB、10 分钟以内的有效音频重试。',
        );
    } finally {
      unsubscribe();
      request.current = null;
      setPending(false);
    }
  }
  return { run, pending, error, cancel: () => request.current?.abort() };
}
