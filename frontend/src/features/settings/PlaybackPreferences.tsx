import { useSyncExternalStore } from 'react';
import {
  playbackQualities,
  isPlaybackQuality,
  type PlaybackQuality,
} from '../../shared/playback-quality.ts';
import { useDanmakuPreferences } from '../../shared/react/danmaku-preferences.tsx';
import { SettingsRow, SettingsSwitch } from './SettingsControls.tsx';

export interface QualityPlayer {
  get(): { quality: { preferred: PlaybackQuality; switching: boolean; notice: string } };
  subscribe(listener: () => void): () => void;
  setQuality(level: PlaybackQuality): void;
}

function QualityPreference({ player }: { player: QualityPlayer }) {
  const { quality } = useSyncExternalStore(player.subscribe, player.get);
  return (
    <SettingsRow
      name="网易云默认音质"
      description={quality.notice || '与播放器同步，实际音质以网易云提供的版本为准。'}
    >
      <select
        aria-label="网易云默认音质"
        value={quality.preferred}
        disabled={quality.switching}
        onChange={(event) => {
          const value = event.currentTarget.value;
          if (isPlaybackQuality(value)) void player.setQuality(value);
        }}
      >
        {Object.entries(playbackQualities).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </SettingsRow>
  );
}

export function PlaybackPreferences({ player }: { player?: QualityPlayer }) {
  const { preferences, updatePreferences } = useDanmakuPreferences();
  return (
    <>
      {player && <QualityPreference player={player} />}
      <SettingsRow name="默认显示弹幕" description="与播放器同步，保留已屏蔽的弹幕类型。">
        <SettingsSwitch
          label="默认显示弹幕"
          checked={preferences.visible}
          onChange={(visible) => updatePreferences({ ...preferences, visible })}
        />
      </SettingsRow>
    </>
  );
}
