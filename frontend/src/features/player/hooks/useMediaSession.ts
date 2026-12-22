import { useEffect, useRef } from 'react';
import { safeCoverUrl, type MusicItem } from '../../../shared/music.ts';

export type DesktopMediaCommand = 'toggle' | 'previous' | 'next';

export interface DesktopPlaybackSnapshot {
  title: string;
  artist: string;
  playing: boolean;
  canPrevious: boolean;
  canNext: boolean;
}

export interface DesktopMediaBridge {
  readonly isDesktop?: boolean;
  onMediaCommand?(listener: (command: DesktopMediaCommand) => void): (() => void) | void;
  reportPlaybackState?(state: DesktopPlaybackSnapshot): void;
}

declare global {
  interface Window {
    omcDesktop?: DesktopMediaBridge;
  }
}

export interface UseMediaSessionOptions {
  track: MusicItem | null;
  paused: boolean;
  following: boolean;
  previousDisabled: boolean;
  nextDisabled: boolean;
  togglePlayback(): void;
  playPrevious(): void;
  playNext(): void;
}

function resolveArtworkSrc(coverUrl: string): string {
  const safe = safeCoverUrl(coverUrl);
  try {
    return new URL(safe, window.location.href).href;
  } catch {
    return safe;
  }
}

function setHandler(
  mediaSession: MediaSession,
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null,
) {
  try {
    mediaSession.setActionHandler(action, handler);
  } catch {
    // 部分运行环境不支持个别媒体动作，忽略即可，不阻断主播放流程。
  }
}

// 同步系统媒体控制（硬件媒体键 / 锁屏卡片）与桌面端托盘、全局快捷键桥接。
export function useMediaSession(options: UseMediaSessionOptions): void {
  const {
    track,
    paused,
    following,
    previousDisabled,
    nextDisabled,
    togglePlayback,
    playPrevious,
    playNext,
  } = options;
  const actionsRef = useRef({
    paused,
    following,
    previousDisabled,
    nextDisabled,
    togglePlayback,
    playPrevious,
    playNext,
  });
  actionsRef.current = {
    paused,
    following,
    previousDisabled,
    nextDisabled,
    togglePlayback,
    playPrevious,
    playNext,
  };

  const trackKey = track?.key ?? '';
  const trackTitle = track?.title ?? '';
  const trackArtist = track?.artist ?? '';
  const trackAlbum = track?.album ?? '';
  const trackCover = track?.coverUrl ?? '';
  const hasTrack = Boolean(track);
  const playing = hasTrack && !paused;
  const canPrevious = !following && !previousDisabled;
  const canNext = !following && !nextDisabled;

  // 1) 更新系统 MediaMetadata（只随曲目切换更新，不随播放进度重复写入）。
  useEffect(() => {
    const mediaSession = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!mediaSession) return;
    if (!hasTrack) {
      mediaSession.metadata = null;
      return;
    }
    if (typeof window !== 'undefined' && typeof window.MediaMetadata === 'function') {
      const src = resolveArtworkSrc(trackCover);
      mediaSession.metadata = new window.MediaMetadata({
        title: trackTitle,
        artist: trackArtist,
        album: trackAlbum,
        artwork: src ? [{ src }] : [],
      });
    }
  }, [hasTrack, trackKey, trackTitle, trackArtist, trackAlbum, trackCover]);

  // 2) 同步播放状态与系统媒体键动作处理（硬件媒体键由浏览器/Electron 原生接管，避免重复触发）。
  useEffect(() => {
    const mediaSession = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!mediaSession) return;
    mediaSession.playbackState = !hasTrack ? 'none' : playing ? 'playing' : 'paused';
    setHandler(mediaSession, 'play', () => {
      if (actionsRef.current.paused) actionsRef.current.togglePlayback();
    });
    setHandler(mediaSession, 'pause', () => {
      if (!actionsRef.current.paused) actionsRef.current.togglePlayback();
    });
    setHandler(
      mediaSession,
      'previoustrack',
      canPrevious ? () => actionsRef.current.playPrevious() : null,
    );
    setHandler(mediaSession, 'nexttrack', canNext ? () => actionsRef.current.playNext() : null);
    return () => {
      setHandler(mediaSession, 'play', null);
      setHandler(mediaSession, 'pause', null);
      setHandler(mediaSession, 'previoustrack', null);
      setHandler(mediaSession, 'nexttrack', null);
    };
  }, [hasTrack, playing, canPrevious, canNext]);

  // 3) 订阅桌面端安全桥接下发的全局组合键与托盘菜单控制命令。
  useEffect(() => {
    const bridge = typeof window !== 'undefined' ? window.omcDesktop : undefined;
    if (!bridge || typeof bridge.onMediaCommand !== 'function') return;
    const unsubscribe = bridge.onMediaCommand((command) => {
      const current = actionsRef.current;
      if (command === 'toggle') current.togglePlayback();
      else if (command === 'previous' && !current.following && !current.previousDisabled)
        current.playPrevious();
      else if (command === 'next' && !current.following && !current.nextDisabled)
        current.playNext();
    });
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  // 4) 向桌面端托盘上报精简后的播放状态，用于刷新托盘菜单标题与禁用态。
  useEffect(() => {
    const bridge = typeof window !== 'undefined' ? window.omcDesktop : undefined;
    if (!bridge || typeof bridge.reportPlaybackState !== 'function') return;
    bridge.reportPlaybackState({
      title: hasTrack ? trackTitle : '',
      artist: hasTrack ? trackArtist : '',
      playing,
      canPrevious,
      canNext,
    });
  }, [hasTrack, trackTitle, trackArtist, playing, canPrevious, canNext]);

  // 视图卸载时重置桌面端托盘状态，避免退出登录后残留旧曲目信息。
  useEffect(() => {
    return () => {
      const bridge = typeof window !== 'undefined' ? window.omcDesktop : undefined;
      if (!bridge || typeof bridge.reportPlaybackState !== 'function') return;
      bridge.reportPlaybackState({
        title: '',
        artist: '',
        playing: false,
        canPrevious: false,
        canNext: false,
      });
    };
  }, []);
}
