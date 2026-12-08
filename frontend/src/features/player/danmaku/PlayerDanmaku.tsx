import { useId, useMemo, useState, type CSSProperties } from 'react';
import {
  createDanmakuClient,
  safeDanmakuMediaUrl,
  type DanmakuClient,
  type DanmakuKind,
} from '../../../services/music/danmaku.ts';
import { useReducedMotion } from '../../../shared/react/hooks.ts';
import { IconButton } from '../../../shared/react/ui.tsx';
import type { MusicItem } from '../../../shared/music.ts';
import { DanmakuPanel, kindLabels } from './DanmakuPanel.tsx';
import { useDanmakuMessages } from './useDanmakuMessages.ts';

const DISPLAY_DURATION_MS = 4800;
const PREF_KEY = 'omc:player:danmaku';
const KINDS = ['text', 'image', 'voice'] as const;
type Preferences = { visible: boolean; blocked: DanmakuKind[] };

function readPreferences(): Preferences {
  try {
    const stored = JSON.parse(window.localStorage.getItem(PREF_KEY) ?? 'null');
    return {
      visible: stored?.visible !== false,
      blocked: KINDS.filter(
        (kind) => Array.isArray(stored?.blocked) && stored.blocked.includes(kind),
      ),
    };
  } catch {
    return { visible: true, blocked: [] };
  }
}

function storePreferences(preferences: Preferences) {
  try {
    window.localStorage.setItem(PREF_KEY, JSON.stringify(preferences));
  } catch {
    // 浏览器禁用存储时仍保留当前播放器内的设置。
  }
}

export interface PlayerDanmakuProps {
  track: MusicItem;
  positionMs: number;
  durationMs: number;
  paused: boolean;
  client?: DanmakuClient;
}

export function PlayerDanmaku({
  track: { source, sourceId },
  positionMs,
  durationMs,
  paused,
  client: injectedClient,
}: PlayerDanmakuProps) {
  const panelId = useId();
  const reduced = useReducedMotion();
  const client = useMemo(() => injectedClient ?? createDanmakuClient(), [injectedClient]);
  const [open, setOpen] = useState(false);
  const [preferences, setPreferences] = useState(readPreferences);
  const track = { source, sourceId };
  const position = Math.max(
    0,
    Math.floor(
      Math.min(
        Number.isFinite(positionMs) ? positionMs : 0,
        Number.isFinite(durationMs) && durationMs > 0 ? durationMs : Number.MAX_SAFE_INTEGER,
      ),
    ),
  );
  const { messages, failed, publish, dismiss } = useDanmakuMessages({
    client,
    track,
    positionMs: position,
    enabled: open || preferences.visible,
  });
  const timeline = messages.filter((message) => !preferences.blocked.includes(message.kind));
  // 根据播放位置而非墙钟计算轨迹。暂停时位置固定，拖动后只渲染目标进度附近的弹幕。
  const flights = preferences.visible
    ? timeline
        .filter(
          (message) =>
            message.positionMs <= position && position - message.positionMs < DISPLAY_DURATION_MS,
        )
        .slice(-3)
    : [];

  function updatePreferences(next: Preferences) {
    setPreferences(next);
    storePreferences(next);
  }

  return (
    <section className="player-danmaku" aria-label="歌曲弹幕" data-player-danmaku>
      <div
        className="player-danmaku-overlay"
        data-player-dm-wall
        data-reduced={reduced}
        data-paused={paused}
        aria-hidden="true"
      >
        {flights.map((message, index) => {
          const progress = (position - message.positionMs) / DISPLAY_DURATION_MS;
          const style = {
            '--dm-travel': `${(1 - progress) * 100}%`,
            '--dm-shift': `${-progress * 100}%`,
            '--dm-lane': index,
          } as CSSProperties;
          const mediaUrl = safeDanmakuMediaUrl(message.mediaUrl, message.id);
          return (
            <div
              key={message.id}
              style={style}
              data-player-dm-flight={message.id}
              data-kind={message.kind}
            >
              {message.kind === 'image' && mediaUrl && <img src={mediaUrl} alt="" />}
              {message.kind === 'voice' && <span>语音弹幕</span>}
              {message.content && <span>{message.content}</span>}
            </div>
          );
        })}
      </div>
      <div className="player-danmaku-toolbar">
        <IconButton
          icon="comment"
          data-player-dm-toggle
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpen(!open)}
        >
          弹幕
        </IconButton>
        <label>
          <input
            type="checkbox"
            data-player-dm-visibility
            checked={preferences.visible}
            onChange={(event) =>
              updatePreferences({ ...preferences, visible: event.currentTarget.checked })
            }
          />
          显示屏幕弹幕
        </label>
      </div>
      {open && (
        <>
          <div className="player-danmaku-filters" role="group" aria-label="屏蔽弹幕类型">
            <span>屏蔽</span>
            {KINDS.map((kind) => (
              <label key={kind}>
                <input
                  type="checkbox"
                  data-player-dm-filter={kind}
                  checked={preferences.blocked.includes(kind)}
                  onChange={(event) => {
                    const blocked = event.currentTarget.checked
                      ? [...preferences.blocked, kind]
                      : preferences.blocked.filter((item) => item !== kind);
                    updatePreferences({ ...preferences, blocked });
                  }}
                />
                {kindLabels[kind]}
              </label>
            ))}
          </div>
          <DanmakuPanel
            id={panelId}
            client={client}
            track={track}
            positionMs={position}
            messages={timeline}
            loadFailed={failed}
            onPublish={publish}
            onRemove={dismiss}
          />
        </>
      )}
    </section>
  );
}

export default PlayerDanmaku;
