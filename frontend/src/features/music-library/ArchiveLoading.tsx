import { modelBytes } from '../../graphics/archive/model-cache';
import { useEffect, useState } from 'react';
import type {
  ArchiveEntryPhase,
  ArchiveFailure,
  ArchiveLoadStage,
} from '../../graphics/archive/scene-host';
import { FALLBACK_COVER } from '../../shared/music';
import type { LibraryAlbum } from './personal-albums';

const steps = {
  download: '下载专辑模型',
  module: '载入三维组件',
  renderer: '初始化图形环境',
  parse: '解析专辑模型',
  warmup: '准备首帧',
  entering: '进入音乐库',
  settling: '定位专辑',
};

const failures: Record<ArchiveFailure, string> = {
  manual: '正在使用二维列表',
  missing: '未找到专辑模型',
  invalid: '模型文件不完整或格式有误',
  network: '专辑模型下载失败',
  download: '专辑模型下载失败',
  module: '三维组件加载失败',
  renderer: '三维渲染不可用',
  parse: '专辑模型解析失败',
  warmup: '三维画面初始化失败',
  context: '三维渲染已中断',
  downloadTimeout: '专辑模型下载超时',
  timeout: '三维场景初始化超时',
};

export function ArchiveProgress({
  phase,
  stage,
  received = 0,
  onSkip,
}: {
  phase: ArchiveEntryPhase;
  stage: ArchiveLoadStage;
  received?: number;
  onSkip?: () => void;
}) {
  const loading = phase === 'loading';
  const step = phase === 'entering' || phase === 'settling' ? phase : stage;
  const downloading = step === 'download';
  const percent = Math.floor((received * 100) / modelBytes);
  const index = Object.keys(steps).indexOf(step) + 1;
  const [compact, setCompact] = useState(() => window.innerWidth <= 900);
  useEffect(() => {
    const resize = () => setCompact(window.innerWidth <= 900);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  return (
    <div className="archive-entry-overlay" data-archive-entry>
      <div className="archive-progress" role="status" data-load-stage={step}>
        <span>{steps[step]}…</span>
        {downloading ? (
          <small>{percent}%</small>
        ) : (
          <small>{String(index).padStart(2, '0')} / 07</small>
        )}
        {downloading && (
          <small>
            {(received / 1e6).toFixed(2)} / {(modelBytes / 1e6).toFixed(2)} MB
          </small>
        )}
        {downloading ? (
          <progress aria-label="模型下载进度" value={received} max={modelBytes} />
        ) : (
          <progress aria-label="音乐库加载阶段" value={index} max={7} />
        )}
      </div>
      {compact && (
        <button type="button" onClick={onSkip} disabled={!onSkip}>
          {loading ? '直接使用二维列表' : '跳过动画'}
        </button>
      )}
    </div>
  );
}

export function ArchiveList({
  albums,
  failure,
  onRetry,
  onOpen,
  hidden,
}: {
  albums: readonly LibraryAlbum[];
  failure: ArchiveFailure;
  onRetry?: () => void;
  onOpen(index: number): void;
  hidden: boolean;
}) {
  return (
    <section className="archive-list" aria-label="二维音乐库" hidden={hidden}>
      <header>
        <div>
          <h2>
            音乐库 <small>{albums.length} 张专辑</small>
          </h2>
          <p role="status">{failures[failure]}</p>
        </div>
        <button type="button" onClick={onRetry}>
          {failure === 'manual' ? '加载三维' : '重试三维'}
        </button>
      </header>
      <ol>
        {albums.map((album, index) => (
          <li key={album.id}>
            <button type="button" onClick={() => onOpen(index)}>
              <img src={album.coverUrl || FALLBACK_COVER} loading="lazy" alt="" />
              <span>
                <strong>{album.title}</strong>
                <small>{album.artist}</small>
              </span>
              <small>{album.totalTracks} 首</small>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
