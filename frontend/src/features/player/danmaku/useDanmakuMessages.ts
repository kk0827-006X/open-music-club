import { useEffect, useRef, useState } from 'react';
import type { DanmakuClient, DanmakuMessage } from '../../../services/music/danmaku.ts';
import type { TrackReference } from '../../../shared/music.ts';
import { useLatest } from '../../../shared/react/hooks.ts';

const POSITION_BUCKET_MS = 8000;
const POLL_INTERVAL_MS = 15000;
const SEEK_DEBOUNCE_MS = 250;
const WINDOW_CAPACITY = 80;

export function useDanmakuMessages({
  client,
  track: { source, sourceId },
  positionMs,
  enabled,
}: {
  client: DanmakuClient;
  track: TrackReference;
  positionMs: number;
  enabled: boolean;
}) {
  const [messages, setMessages] = useState<DanmakuMessage[]>([]);
  const [failed, setFailed] = useState(false);
  const [seekRevision, setSeekRevision] = useState(0);
  const mutationRevision = useRef(0);
  const previousPosition = useRef(positionMs);
  const currentPosition = useLatest(positionMs);
  const bucket = Math.floor(positionMs / POSITION_BUCKET_MS);

  useEffect(() => {
    const delta = positionMs - previousPosition.current;
    previousPosition.current = positionMs;
    if (delta < -100 || delta > 2500) setSeekRevision((value) => value + 1);
  }, [positionMs]);

  useEffect(() => {
    if (!enabled) return;
    let pending: AbortController | undefined;
    let timer: number | undefined;

    async function poll() {
      if (document.hidden || pending) return;
      const request = new AbortController();
      const startedAt = mutationRevision.current;
      pending = request;
      try {
        const next = await client.list(
          { source, sourceId },
          currentPosition.current,
          request.signal,
        );
        if (!request.signal.aborted && startedAt === mutationRevision.current) {
          setMessages(next.slice(0, WINDOW_CAPACITY));
          setFailed(false);
        }
      } catch {
        if (!request.signal.aborted && startedAt === mutationRevision.current) setFailed(true);
      } finally {
        if (pending === request) pending = undefined;
      }
    }

    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void poll(), SEEK_DEBOUNCE_MS);
    }

    function onVisibilityChange() {
      if (document.hidden) {
        window.clearTimeout(timer);
        pending?.abort();
        pending = undefined;
      } else {
        schedule();
      }
    }

    schedule();
    const interval = window.setInterval(() => void poll(), POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      pending?.abort();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [bucket, client, currentPosition, enabled, seekRevision, source, sourceId]);

  function publish(message: DanmakuMessage) {
    mutationRevision.current += 1;
    setMessages((items) =>
      [...items.filter((item) => item.id !== message.id), message]
        .sort((a, b) => a.positionMs - b.positionMs || a.id - b.id)
        .slice(-WINDOW_CAPACITY),
    );
  }

  function dismiss(id: number) {
    mutationRevision.current += 1;
    setMessages((items) => items.filter((item) => item.id !== id));
  }

  return { messages, failed, publish, dismiss };
}
