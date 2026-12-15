import { AvatarArtwork } from './AvatarArtwork.tsx';
import { MusicAssistant } from './MusicAssistant.tsx';
import { features, reasons, type Adjust } from './music/assistant.ts';
import type { AvatarConfig } from './model.ts';
import type { SongAnalysis, useSongOutfit } from './music/use-song-outfit.ts';

function Bar({ name, value, text }: { name: string; value: number; text: string }) {
  return (
    <div className="music-bar">
      <span>{name}</span>
      <span aria-hidden="true">
        <i style={{ width: value * 100 + '%' }} />
      </span>
      <strong>{text}</strong>
    </div>
  );
}

function Reasons({ analysis }: { analysis: SongAnalysis }) {
  return (
    <section className="auto-panel panel-head">
      <h2>
        穿搭依据 <em>Styling</em>
      </h2>
      <dl className="music-reasons">
        {reasons(analysis).map(({ title, reason }) => (
          <div key={title}>
            <dt>{title}</dt>
            <dd>{reason}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function MusicAvatarView({
  config,
  analysis,
  edited,
  onAdjust,
  onWorkshop,
  music,
  disabled,
}: {
  config: AvatarConfig;
  analysis: SongAnalysis | null;
  edited: boolean;
  onAdjust: Adjust;
  onWorkshop: () => void;
  music: ReturnType<typeof useSongOutfit>;
  disabled: boolean;
}) {
  return (
    <div className="auto-layout music-avatar">
      <aside className="auto-stage-card">
        <div className="auto-stage-inner">
          <AvatarArtwork config={config} label="音乐小人预览" />
        </div>
        <p className="auto-caption" role="status">
          {music.pending
            ? '正在分析当前歌曲…'
            : analysis
              ? '生成自《' + analysis.title + '》 · ' + analysis.label + '风格'
              : '当前形象 · 尚未分析'}
        </p>
        <button
          type="button"
          className="btn btn--primary"
          disabled={disabled}
          onClick={music.pending ? music.cancel : music.run}
        >
          {music.pending ? '取消分析' : '用当前歌曲生成穿搭'}
        </button>
        {music.error && (
          <p className="auto-caption" role="alert">
            {music.error}
          </p>
        )}
      </aside>
      {analysis && !music.pending ? (
        <div className="music-panels">
          <MusicAssistant
            analysis={analysis}
            onAdjust={onAdjust}
            disabled={disabled}
            onWorkshop={onWorkshop}
          />
          <section className="auto-panel panel-head">
            <h2>
              八维特征 <em>{edited ? '手动调节' : '歌曲原值'}</em>
            </h2>
            <p className="hint">拖动滑块可预览穿搭和风格变化，不会改变歌曲播放。</p>
            <div className="music-features">
              {Object.entries(features).map(([key, name]) => {
                const value = analysis.features[key];
                const text =
                  key === 'bpm'
                    ? analysis.bpm + ' BPM'
                    : key === 'mode'
                      ? value
                        ? '大调'
                        : '小调'
                      : value.toFixed(3);
                return (
                  <label key={key} className="music-bar">
                    <span>{name}</span>
                    <input
                      type="range"
                      aria-label={name}
                      aria-valuetext={text}
                      min={0}
                      max={1}
                      step={key === 'mode' ? 1 : 0.001}
                      value={value}
                      disabled={disabled}
                      onChange={(event) =>
                        onAdjust({ ...analysis.features, [key]: event.currentTarget.valueAsNumber })
                      }
                    />
                    <strong>{text}</strong>
                  </label>
                );
              })}
            </div>
            <button
              type="button"
              className="btn"
              disabled={disabled || !edited}
              onClick={() => onAdjust(null)}
            >
              恢复歌曲原始特征
            </button>
          </section>
          <section className="auto-panel panel-head">
            <h2>
              风格概率 <em>Top 4 / 12</em>
            </h2>
            <div className="music-ranking">
              {analysis.probabilities.slice(0, 4).map(({ id, name, probability }) => (
                <Bar
                  key={id}
                  name={name}
                  value={probability}
                  text={(probability * 100).toFixed(1) + '%'}
                />
              ))}
            </div>
            <p className="hint">
              {analysis.fallback
                ? '最高概率低于 30%，已按知识库中最相近的样本选择'
                : '按模型预测概率最高的风格选择了'}
              「{analysis.label}」穿搭。
            </p>
          </section>
          <Reasons analysis={analysis} />
        </div>
      ) : (
        <section className="auto-panel panel-head">
          <h2>{music.pending ? '正在提取八维特征' : '听一首歌，生成一套穿搭'}</h2>
          <p className="hint">
            播放歌曲后点击生成，即可查看八维特征、风格概率和穿搭依据。生成会更新当前预览，沿用自动换装的锁定和配色设置。保存形象后才会加入「我的形象」。
          </p>
        </section>
      )}
    </div>
  );
}
