import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  readLowArchiveQuality,
  saveLowArchiveQuality,
} from '../../features/settings/archive-quality';
import { readPlaybackMotion, savePlaybackMotion } from '../../features/settings/playback-motion';
import { demoAlbums } from '../../features/music-library/album-data.ts';
import {
  mountArchiveScene,
  type ArchiveEntryPhase,
  type ArchiveLoadStage,
  type ArchiveFailure,
} from '../../graphics/archive/scene-host.ts';
import { useReducedMotion } from '../../shared/react/hooks.ts';
import type { WorkspaceProps, WorkspaceRefs, WorkspaceScene } from '../types.ts';
import type { WorkspacePage } from '../routes.ts';

export function useWorkspaceScene({
  player,
  loadScene,
  page,
  expanded,
  settingsOpen,
  refs,
}: {
  player: WorkspaceProps['player'];
  loadScene: WorkspaceProps['loadScene'];
  page: WorkspacePage;
  expanded: boolean;
  settingsOpen: boolean;
  refs: Pick<WorkspaceRefs, 'sceneContainer' | 'library'>;
}) {
  const { sceneContainer, library } = refs;
  const [lowPerformance, setLowPerformance] = useState(() => {
    try {
      return window.localStorage.getItem('omc:low-performance') === 'true';
    } catch {
      return false;
    }
  });
  const changeLowPerformance = (enabled: boolean) => {
    setLowPerformance(enabled);
    try {
      window.localStorage.setItem('omc:low-performance', String(enabled));
    } catch {
      // 禁用存储时只保留当前会话的设置。
    }
  };
  const reduced = useReducedMotion() || lowPerformance;
  const [motionPreference, setPlaybackMotion] = useState(readPlaybackMotion);
  const [qualityPreference, setLowArchiveQuality] = useState(readLowArchiveQuality);
  const playbackMotion = !lowPerformance && motionPreference;
  const lowArchiveQuality = lowPerformance || qualityPreference;
  const changePlaybackMotion = (enabled: boolean) => {
    savePlaybackMotion(enabled);
    setPlaybackMotion(enabled);
  };
  const changeLowArchiveQuality = (enabled: boolean) => {
    saveLowArchiveQuality(enabled);
    setLowArchiveQuality(enabled);
  };
  const [scene, setScene] = useState<WorkspaceScene | null>(null);
  const [entryPhase, setEntryPhase] = useState<ArchiveEntryPhase>('loading');
  const [loadStage, setLoadStage] = useState<ArchiveLoadStage>('download');
  const [modelProgress, setModelProgress] = useState(0);
  const [failure, setFailure] = useState<ArchiveFailure>();
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    setFailure(undefined);
    setModelProgress(0);
    setLoadStage('download');
    setEntryPhase('loading');
    setAttempt((previous) => previous + 1);
  };
  // 隐藏档案墙暂停入场时，仍允许其他页面的共享导航和播放器交互。
  const pageEntryPhase = page === 'archive' ? entryPhase : 'ready';
  const entering = pageEntryPhase !== 'ready' && pageEntryPhase !== 'failed';
  const sceneInputs = useRef({ loadScene, reduced, lowArchiveQuality, playbackMotion });
  sceneInputs.current = { loadScene, reduced, lowArchiveQuality, playbackMotion };
  useLayoutEffect(() => {
    if (!sceneContainer.current) return;
    const host = mountArchiveScene(sceneContainer.current, {
      resetAudioBands: () => player.resetAudioBands?.(),
      readAudioBands: (now) =>
        player.readAudioBands?.(now) ?? { low: 0, mid: 0, high: 0, activity: 0 },
      audioEnabled: sceneInputs.current.playbackMotion,
      lowQuality: sceneInputs.current.lowArchiveQuality,
      entry: true,
      retry: attempt > 0,
      onModelProgress: setModelProgress,
      onLoadStage: setLoadStage,
      onFailure: setFailure,
      onEntryPhase: setEntryPhase,
      reduced: sceneInputs.current.reduced,
      initialRecord: 16,
      covers: demoAlbums.map((album) => album.coverUrl),
      loadScene: sceneInputs.current.loadScene,
      afterUpdate: (visibility, now) => library.current?.afterUpdate(visibility, now) ?? true,
      onSelect: (index, cell) => library.current?.selectRecord(index, cell ? { cell } : undefined),
      onNavigate: (axis, direction) => library.current?.navigate(axis, direction),
    });
    setScene(host);
    return () => host.destroy();
  }, [loadScene, player, sceneContainer, library, attempt]);
  useEffect(() => {
    scene?.setVisible(page === 'archive' && !expanded && !settingsOpen);
  }, [scene, page, expanded, settingsOpen]);
  useEffect(() => {
    scene?.setReduced(reduced);
  }, [scene, reduced]);
  useEffect(() => {
    scene?.setAudioEnabled(playbackMotion);
  }, [scene, playbackMotion]);
  useEffect(() => {
    scene?.setLowQuality(lowArchiveQuality);
  }, [scene, lowArchiveQuality]);
  return {
    scene,
    entryPhase,
    loadStage,
    modelProgress,
    failure,
    retry,
    pageEntryPhase,
    entering,
    lowPerformance,
    changeLowPerformance,
    playbackMotion,
    changePlaybackMotion,
    lowArchiveQuality,
    changeLowArchiveQuality,
  };
}
