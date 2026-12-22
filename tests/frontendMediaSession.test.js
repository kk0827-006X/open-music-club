const assert = require('node:assert/strict');
const path = require('node:path');
const { describe, it } = require('node:test');
const { pathToFileURL } = require('node:url');
const { withReactHarness } = require('./helpers/reactHarness');

const projectRoot = path.resolve(__dirname, '..');
const load = (name) => import(pathToFileURL(path.join(projectRoot, 'frontend/src', name)).href);

const song = (id, title) => ({
  key: `local:${id}`,
  source: 'local',
  sourceId: String(id),
  kind: 'song',
  title,
  artist: `歌手 ${id}`,
  album: `专辑 ${id}`,
  coverUrl: `/api/local/music/${id}/cover`,
  duration: '3:20',
  year: '2026',
  description: '',
});

describe('useMediaSession 系统媒体键与桌面端桥接', () => {
  it('同步 MediaMetadata 与 playbackState，响应硬件媒体键和桌面命令，并在跟随态禁用切歌', async () => {
    await withReactHarness(async (harness) => {
      const { useMediaSession } = await load('features/player/hooks/useMediaSession.ts');
      const handlers = new Map();
      const mediaSession = {
        metadata: null,
        playbackState: 'none',
        setActionHandler(action, handler) {
          handlers.set(action, handler);
        },
      };
      class FakeMediaMetadata {
        constructor(init) {
          Object.assign(this, init);
        }
      }

      const originalMediaSession = Object.getOwnPropertyDescriptor(
        harness.window.navigator,
        'mediaSession',
      );
      const originalMetadata = harness.window.MediaMetadata;
      Object.defineProperty(harness.window.navigator, 'mediaSession', {
        configurable: true,
        value: mediaSession,
      });
      harness.window.MediaMetadata = FakeMediaMetadata;

      let desktopListener = null;
      const reportedStates = [];
      let unsubscribed = false;
      harness.window.omcDesktop = {
        isDesktop: true,
        onMediaCommand(listener) {
          desktopListener = listener;
          return () => {
            unsubscribed = true;
            desktopListener = null;
          };
        },
        reportPlaybackState(state) {
          reportedStates.push(state);
        },
      };

      const calls = [];
      const { createElement } = harness.React;
      function Probe(props) {
        useMediaSession(props);
        return null;
      }

      try {
        const track1 = song(1, '起风了');
        const baseProps = {
          track: track1,
          paused: false,
          following: false,
          previousDisabled: false,
          nextDisabled: false,
          togglePlayback: () => calls.push('toggle'),
          playPrevious: () => calls.push('previous'),
          playNext: () => calls.push('next'),
        };

        await harness.render(createElement(Probe, baseProps));

        assert.equal(mediaSession.playbackState, 'playing');
        assert.equal(mediaSession.metadata.title, '起风了');
        assert.equal(mediaSession.metadata.artist, '歌手 1');
        assert.match(mediaSession.metadata.artwork[0].src, /\/api\/local\/music\/1\/cover$/);
        assert.deepEqual(reportedStates.at(-1), {
          title: '起风了',
          artist: '歌手 1',
          playing: true,
          canPrevious: true,
          canNext: true,
        });

        // 正在播放时触发 play 应幂等不误暂停；触发 pause 才调用 togglePlayback
        handlers.get('play')();
        assert.deepEqual(calls, []);
        handlers.get('pause')();
        handlers.get('previoustrack')();
        handlers.get('nexttrack')();
        assert.deepEqual(calls, ['toggle', 'previous', 'next']);

        // 桌面端全局快捷键与托盘命令
        calls.length = 0;
        desktopListener('toggle');
        desktopListener('previous');
        desktopListener('next');
        assert.deepEqual(calls, ['toggle', 'previous', 'next']);

        // 一起听跟随态：系统切歌动作置空，且忽略桌面端切歌命令，仅允许播放/暂停
        calls.length = 0;
        await harness.render(
          createElement(Probe, {
            ...baseProps,
            paused: true,
            following: true,
          }),
        );
        assert.equal(mediaSession.playbackState, 'paused');
        assert.equal(handlers.get('previoustrack'), null);
        assert.equal(handlers.get('nexttrack'), null);
        desktopListener('previous');
        desktopListener('next');
        desktopListener('toggle');
        handlers.get('play')();
        handlers.get('pause')();
        assert.deepEqual(calls, ['toggle', 'toggle']);
        assert.deepEqual(reportedStates.at(-1), {
          title: '起风了',
          artist: '歌手 1',
          playing: false,
          canPrevious: false,
          canNext: false,
        });

        // 卸载时清理监听并重置托盘状态
        await harness.unmount();
        assert.equal(unsubscribed, true);
        assert.equal(handlers.get('play'), null);
        assert.equal(handlers.get('pause'), null);
        assert.deepEqual(reportedStates.at(-1), {
          title: '',
          artist: '',
          playing: false,
          canPrevious: false,
          canNext: false,
        });
      } finally {
        if (originalMediaSession) {
          Object.defineProperty(harness.window.navigator, 'mediaSession', originalMediaSession);
        } else {
          delete harness.window.navigator.mediaSession;
        }
        harness.window.MediaMetadata = originalMetadata;
        delete harness.window.omcDesktop;
      }
    });
  });
});
