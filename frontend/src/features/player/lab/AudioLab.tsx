import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal, Icon } from '../../../shared/react/ui';
import { useReducedMotion } from '../../../shared/react/hooks';
import { formatPlaybackTime as clock } from '../../../shared/format';
import type { PlayerController, PlayerState } from '../player-core';
import { clear, exportProfile, liveCharts, profileChart, readouts } from './display';
import { views, type Profile, type View } from './profile';
import { liveMeter, type Metrics } from './signal';
import { FingerprintPanel } from './fingerprint/FingerprintPanel.tsx';
import { generateProfile, ProfileError } from './source';

type Props = {
  player: PlayerController;
  state: PlayerState;
  following: boolean;
  toggle(): void;
  onClosed(): void;
};

function Readouts({ values }: { values?: Metrics }) {
  return (
    <dl className="lab-meters">
      {readouts(values).map(([label, value, unit]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            {value}
            <small>{unit}</small>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Live({ player, paused }: { player: PlayerController; paused: boolean }) {
  const bars = useRef<HTMLCanvasElement>(null);
  const history = useRef<HTMLCanvasElement>(null);
  const [metrics, setMetrics] = useState<Metrics>();
  const [status, setStatus] = useState('等待信号');
  const reduced = useReducedMotion();
  useEffect(() => {
    const chart = bars.current?.getContext('2d'),
      fall = history.current?.getContext('2d');
    if (!chart || !fall) return;
    clear(chart);
    clear(fall);
    setMetrics(undefined);
    if (paused) {
      setStatus('已暂停');
      return;
    }
    const pcm = new Float32Array(2048),
      bins = new Float32Array(1024);
    let meter = liveMeter(),
      frame = 0,
      last = -Infinity,
      drawn = -Infinity;
    let position = 0;
    const tick = (ms: number) => {
      frame = requestAnimationFrame(tick);
      if (ms - last < 32) return;
      const time = player.get().currentTime;
      if (ms - last > 1000 || Math.abs(time - position) > 0.85) {
        meter = liveMeter();
        clear(fall);
        setMetrics(undefined);
      }
      position = time;
      last = ms;
      const rate = player.readMeter(pcm, bins);
      if (!rate) {
        setStatus(rate === null ? '当前环境不支持实时分析' : '等待音频');
        setMetrics(undefined);
        clear(chart);
        return;
      }
      const values = meter.sample(ms / 1000, pcm, bins, rate);
      if (ms - drawn >= (reduced ? 250 : 32)) {
        liveCharts(chart, fall, meter.rows);
        drawn = ms;
      }
      if (values) {
        setStatus(values.peak <= -120 ? '静音' : '实时采样');
        setMetrics(values);
      }
    };
    const visibility = () => {
      cancelAnimationFrame(frame);
      if (!document.hidden) frame = requestAnimationFrame(tick);
    };
    visibility();
    document.addEventListener('visibilitychange', visibility);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [player, paused, reduced]);
  return (
    <>
      <div className="lab-display">
        <div className="lab-legend">
          <span>实时频谱　/　32 BAND</span>
          <span data-lab-status>{status}</span>
        </div>
        <canvas ref={bars} width={960} height={180} aria-label="32 段实时频谱" />
        <div className="lab-scale">
          {['40 Hz', '160', '630', '2.5k', '10k'].map((f) => (
            <span key={f}>{f}</span>
          ))}
        </div>
        <div className="lab-waterfall">
          <canvas
            ref={history}
            width={720}
            height={128}
            aria-label="频谱瀑布图，低频在下，最新信号在右"
          />
          <div>
            <span>10 kHz</span>
            <span>40 Hz</span>
          </div>
        </div>
        <div className="lab-legend">
          <span>频谱瀑布图 →</span>
          <span>
            −85 dB <i /> −20 dB
          </span>
        </div>
      </div>
      <Readouts values={metrics} />
    </>
  );
}

function Archive({
  profile,
  view,
  select,
}: {
  profile: Profile;
  view: View;
  select: (mode: View) => void;
}) {
  const chart = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = chart.current?.getContext('2d');
    if (ctx) profileChart(ctx, profile, view);
  }, [profile, view]);
  return (
    <>
      <div className="lab-display">
        <div className="lab-legend">
          <span>声纹档案</span>
          <div role="group" aria-label="频谱视图">
            {(Object.keys(views) as View[]).map((mode) => (
              <button
                type="button"
                key={mode}
                aria-pressed={mode === view}
                onClick={() => select(mode)}
              >
                {views[mode]}
              </button>
            ))}
          </div>
        </div>
        <canvas width={1440} height={480} ref={chart} aria-label={'音频波形与' + views[view]} />
        <div className="lab-scale">
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i}>{clock((profile.seconds * i) / 4)}</span>
          ))}
        </div>
        <div className="lab-legend">
          <span>{view === 'mfcc' ? '倒谱系数　1–13 阶' : '频率 ↑　最高 10 kHz'}</span>
          <span>
            {view === 'mfcc' ? '负' : '弱'} <i /> {view === 'mfcc' ? '正' : '强'}
          </span>
        </div>
      </div>
      <Readouts values={profile} />
      <div className="lab-segments">
        <strong>分段 BPM</strong>
        {profile.segments.map((bpm, i) => (
          <span key={i}>
            <small>{clock(i * 15)}</small>
            {bpm ?? '—'}
          </span>
        ))}
      </div>
    </>
  );
}

function LabSession({ player, state, following, toggle }: Props) {
  const [identify, setIdentify] = useState(false);
  const [profile, setProfile] = useState<Profile>();
  const [view, setView] = useState<View>('spectrum');
  const [live, setLive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const job = useRef<AbortController | null>(null);
  const track = state.track!;
  useLayoutEffect(
    () => () => {
      job.current?.abort();
    },
    [],
  );
  const generate = async () => {
    if (job.current) return;
    if (profile) {
      setLive(false);
      return;
    }
    const audio = player.analysisSource();
    if (!audio || audio.track !== track) {
      setError('音源尚未就绪，请重新播放后再试。');
      return;
    }
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setError('');
    try {
      const result = await generateProfile(track, audio.src, audio.duration, controller.signal);
      const current = player.analysisSource();
      if (controller.signal.aborted || current?.track !== track || current.src !== audio.src)
        return;
      setProfile(result);
      setLive(false);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(
          e instanceof ProfileError
            ? e.message
            : track.source === 'netease'
              ? '网易云音源可能限制跨域读取，或浏览器无法解码。仍可使用实时频谱。'
              : '音频读取超时或格式不支持，请重试。',
        );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (job.current === controller) job.current = null;
    }
  };
  return (
    <>
      <div className="lab-track">
        <div>
          <strong>{track.title}</strong>
          <span>
            {track.artist} · {track.source === 'local' ? '本地音乐' : '网易云音乐'}
          </span>
        </div>
        <time>
          {clock(state.currentTime)} / {clock(state.duration)}
        </time>
        {!following && (
          <button
            type="button"
            onClick={toggle}
            aria-label={state.paused ? '继续播放' : '暂停播放'}
          >
            <Icon name={state.paused ? 'play' : 'pause'} />
          </button>
        )}
      </div>
      {identify ? (
        <FingerprintPanel back={() => setIdentify(false)} />
      ) : (
        <>
          {live || !profile ? (
            <Live player={player} paused={state.paused} />
          ) : (
            <Archive profile={profile} view={view} select={setView} />
          )}
          {error && (
            <p className="lab-error" role="alert">
              {error}
            </p>
          )}
          <footer className="lab-footer">
            <p role="status">
              {busy
                ? '正在读取音频并计算声纹…'
                : live
                  ? '档案仅在本机生成，最多分析前 120 秒。'
                  : '已分析 ' + clock(profile?.seconds ?? 0) + ' · 每 15 秒估算一次节拍'}
            </p>
            {!busy && (
              <button type="button" onClick={() => setIdentify(true)}>
                听歌识曲
              </button>
            )}
            {busy ? (
              <button
                type="button"
                onClick={() => {
                  job.current?.abort();
                  job.current = null;
                  setBusy(false);
                }}
              >
                取消分析
              </button>
            ) : live ? (
              <button
                type="button"
                className="lab-action"
                onClick={generate}
                disabled={state.quality.switching}
              >
                {profile ? '查看声纹档案' : '生成声纹档案'}
              </button>
            ) : (
              profile && (
                <div>
                  <button type="button" onClick={() => setLive(true)}>
                    返回实时
                  </button>
                  <button
                    type="button"
                    className="lab-action"
                    onClick={() => exportProfile(profile, view, track.title, track.artist)}
                  >
                    导出 PNG
                  </button>
                </div>
              )
            )}
          </footer>
        </>
      )}
    </>
  );
}

export default function AudioLab(props: Props) {
  const [open, setOpen] = useState(true);
  const { state } = props;
  return createPortal(
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      onAfterClose={props.onClosed}
      className="audio-lab"
      data-audio-lab
      aria-label="音频实验室"
      closeButton={{ label: '关闭音频实验室' }}
    >
      <header className="lab-header">
        <h2>音频实验室</h2>
        <span>AUDIO LAB</span>
      </header>
      <LabSession
        key={JSON.stringify([state.track?.key, state.quality.actual, state.quality.switching])}
        {...props}
      />
    </Modal>,
    document.body,
  );
}
