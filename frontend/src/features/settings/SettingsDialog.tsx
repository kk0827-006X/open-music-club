import { PlaybackPreferences, type QualityPlayer } from './PlaybackPreferences.tsx';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Modal } from '../../shared/react/ui.tsx';
import { getThemeState, setThemePreference, subscribeTheme } from '../../shared/theme.ts';
import { NeteaseAccountPanel } from './NeteaseAccountPanel.tsx';
import { AccountClosureSettings } from './AccountClosureDialog.tsx';
import { SettingsRow, SettingsSwitch } from './SettingsControls.tsx';
import { PasswordForm } from '../auth/PasswordForm.tsx';
import { TwoFactorPanel } from '../auth/TwoFactorPanel.tsx';

const categories = [
  ['account', '账号与安全'],
  ['playback', '播放偏好'],
  ['appearance', '外观与动效'],
  ['about', '关于'],
] as const;
type Category = (typeof categories)[number][0];
export interface SettingsDialogHandle {
  readonly open: boolean;
  show(opener?: HTMLElement): void;
  close(): void;
}

export const SettingsDialog = forwardRef<
  SettingsDialogHandle,
  {
    role?: 'admin' | 'user';
    qualityPlayer?: QualityPlayer;
    lowPerformance?: boolean;
    onLowPerformanceChange?: (enabled: boolean) => void;
    playbackMotion?: boolean;
    onPlaybackMotionChange?: (enabled: boolean) => void;
    lowArchiveQuality?: boolean;
    onLowArchiveQualityChange?: (enabled: boolean) => void;
    keepPlayerVisible?: boolean;
    onKeepPlayerVisibleChange?: (enabled: boolean) => void;
    logout?: () => Promise<void>;
    onAccountClosed?: () => void;
    onOpen: () => void;
    onClose: () => void;
  }
>(function SettingsDialog(
  {
    role = 'user',
    logout,
    onAccountClosed,
    onOpen,
    onClose,
    qualityPlayer,
    lowPerformance = false,
    onLowPerformanceChange,
    playbackMotion = true,
    onPlaybackMotionChange,
    lowArchiveQuality = false,
    onLowArchiveQualityChange,
    keepPlayerVisible = false,
    onKeepPlayerVisibleChange,
  },
  ref,
) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category>('appearance');
  const [neteaseOpen, setNeteaseOpen] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [factor, setFactor] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [theme, setTheme] = useState(getThemeState);
  const openRef = useRef(false);
  const busyRef = useRef(false);
  const closingRef = useRef(false);
  const mounted = useRef(false);
  const generation = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  const callbacks = useRef({ logout, onOpen, onClose });
  callbacks.current = { logout, onOpen, onClose };

  useEffect(() => {
    mounted.current = true;
    const unsubscribe = subscribeTheme(setTheme);
    return () => {
      mounted.current = false;
      generation.current++;
      unsubscribe();
    };
  }, []);
  const reportBusy = (value: boolean) => {
    if (!mounted.current) return;
    busyRef.current = value;
    setBusy(value);
  };
  const close = () => {
    if (!openRef.current || closingRef.current || busyRef.current) return;
    closingRef.current = true;
    setOpen(false);
  };
  const finishClose = () => {
    if (!mounted.current || !closingRef.current) return;
    openRef.current = false;
    closingRef.current = false;
    setFactor(false);
    setChangingPassword(false);
    setNeteaseOpen(false);
    callbacks.current.onClose();
    opener.current?.focus();
  };
  useImperativeHandle(ref, () => ({
    get open() {
      return openRef.current;
    },
    show(button?: HTMLElement) {
      if (!mounted.current || openRef.current) return;
      opener.current =
        button ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      generation.current++;
      setCategory('appearance');
      setFactor(false);
      setChangingPassword(false);
      setNeteaseOpen(false);
      setStatus('');
      setTheme(getThemeState());
      openRef.current = true;
      setOpen(true);
      callbacks.current.onOpen();
    },
    close,
  }));

  async function exit() {
    if (!callbacks.current.logout || busyRef.current || closingRef.current) return;
    const id = generation.current;
    reportBusy(true);
    setStatus('正在退出…');
    try {
      await callbacks.current.logout();
    } catch {
      if (mounted.current && id === generation.current) {
        reportBusy(false);
        setStatus('退出失败，请稍后重试');
      }
    }
  }
  const heading = (title: string) => (
    <div className="settings-section-heading">
      <h3 id="settings-section-title">{title}</h3>
    </div>
  );
  const section = () => {
    if (neteaseOpen && role === 'admin') return <NeteaseAccountPanel />;
    if (changingPassword)
      return (
        <PasswordForm
          mode="change"
          onBusyChange={reportBusy}
          onComplete={() => window.location.assign('/login')}
        />
      );
    if (factor) return <TwoFactorPanel onBusyChange={reportBusy} />;
    if (category === 'appearance')
      return (
        <>
          {heading('外观与动效')}
          <SettingsRow name="界面主题" description="立即生效；跟随系统会自动响应系统配色变化">
            <div className="settings-theme-options" role="group" aria-label="界面主题">
              {(
                [
                  ['light', '暖昼'],
                  ['dark', '深夜'],
                  ['system', '跟随系统'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  data-theme-preference={mode}
                  aria-pressed={theme.preference === mode}
                  onClick={() => setThemePreference(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </SettingsRow>
          <SettingsRow name="播放器常驻显示" description="开启后底部播放栏保持显示">
            <SettingsSwitch
              label="播放器常驻显示"
              checked={keepPlayerVisible}
              onChange={onKeepPlayerVisibleChange}
            />
          </SettingsRow>
          <SettingsRow
            name="低性能模式"
            description="档案墙使用流畅画质，减少动画并暂停音乐律动。关闭后恢复原设置。"
          >
            <SettingsSwitch
              label="低性能模式"
              checked={lowPerformance}
              onChange={onLowPerformanceChange}
            />
          </SettingsRow>
          <SettingsRow
            name="降低三维档案墙画质"
            description="关闭时使用原始画质，开启后使用流畅画质"
          >
            <SettingsSwitch
              label="降低三维档案墙画质"
              disabled={lowPerformance}
              checked={lowArchiveQuality}
              onChange={onLowArchiveQualityChange}
            />
          </SettingsRow>
          <SettingsRow name="播放动效" description="专辑档案随音乐起伏；关闭可减少性能开销">
            <SettingsSwitch
              label="播放动效"
              disabled={lowPerformance}
              checked={playbackMotion}
              onChange={onPlaybackMotionChange}
            />
          </SettingsRow>
        </>
      );
    if (category === 'playback')
      return (
        <>
          {heading('播放偏好')}
          <PlaybackPreferences player={qualityPlayer} />
        </>
      );
    if (category === 'account')
      return (
        <>
          {heading('账号与安全')}
          <SettingsRow name="修改密码" description="账号密码管理">
            <button type="button" data-settings-password onClick={() => setChangingPassword(true)}>
              修改密码
            </button>
          </SettingsRow>
          <SettingsRow name="两步验证" description="认证器与一次性恢复码管理">
            <button
              type="button"
              data-settings-factor
              onClick={() => {
                setFactor(true);
                setStatus('');
              }}
            >
              管理 2FA
            </button>
          </SettingsRow>
          {role === 'admin' && (
            <SettingsRow name="网易云账号" description="管理员扫码连接全站共用的网易云身份">
              <button type="button" data-settings-netease onClick={() => setNeteaseOpen(true)}>
                管理网易云账号
              </button>
            </SettingsRow>
          )}
          <SettingsRow name="退出当前登录" description="清除当前会话，停止播放并返回登录页">
            <button
              type="button"
              data-settings-logout
              disabled={!logout || busy}
              onClick={() => void exit()}
            >
              退出登录
            </button>
          </SettingsRow>
          {onAccountClosed && (
            <AccountClosureSettings
              administrator={role === 'admin'}
              settingsOpen={open}
              onBusyChange={reportBusy}
              onComplete={onAccountClosed}
            />
          )}
        </>
      );
    return (
      <>
        {heading('关于')}
        <SettingsRow name="音乐来源" description="本地音乐与网易云独立存储，共用播放器">
          <span>LOCAL / NETEASE</span>
        </SettingsRow>
        <SettingsRow name="Open Music Club" description="社区音乐终端">
          <span>MUSIC ARCHIVE</span>
        </SettingsRow>
      </>
    );
  };
  const feedback =
    status ||
    (category === 'appearance'
      ? `${theme.preference === 'system' ? '跟随系统 · ' : ''}当前为${theme.resolved === 'dark' ? '深色' : '浅色'}${theme.persisted ? '' : '；浏览器无法保存偏好'}`
      : '');
  return (
    <Modal
      open={open}
      onClose={close}
      onAfterClose={finishClose}
      busy={busy}
      closeButton={{ label: '关闭设置', marker: 'data-settings-close' }}
      className="settings-dialog"
      data-settings-dialog
      aria-labelledby="settings-title"
    >
      <header className="settings-header">
        <h2 id="settings-title">设置</h2>
      </header>
      <div className="settings-layout">
        <aside className="settings-sidebar">
          <nav aria-label="设置分类">
            {categories.map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-settings-category={id}
                aria-current={category === id ? 'page' : 'false'}
                disabled={busy}
                onClick={() => {
                  setCategory(id);
                  setFactor(false);
                  setChangingPassword(false);
                  setNeteaseOpen(false);
                  setStatus('');
                }}
              >
                {label}
              </button>
            ))}
          </nav>
        </aside>
        <section className="settings-operations" aria-labelledby="settings-section-title">
          <div data-settings-content>{section()}</div>
          <footer>
            <span data-settings-status role="status">
              {feedback}
            </span>
          </footer>
        </section>
      </div>
    </Modal>
  );
});
