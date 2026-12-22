const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');
const { DEFAULT_APP_URL, resolveDesktopConfig } = require('../src/config.cjs');
const {
  evaluatePermission,
  isSafeExternalUrl,
  isSameOriginUrl,
  isValidMediaCommand,
  sanitizePlaybackState,
} = require('../src/security.cjs');
const { DEFAULT_WINDOW_STATE, loadWindowState, saveWindowState } = require('../src/window-state.cjs');

describe('desktop config', () => {
  it('默认指向 https://webkk.xyz 且支持合法 HTTPS 与回环开发地址', () => {
    const defaults = resolveDesktopConfig({});
    assert.equal(defaults.targetUrl, `${DEFAULT_APP_URL}/`);
    assert.equal(defaults.targetOrigin, 'https://webkk.xyz');
    assert.equal(defaults.isLoopback, false);
    assert.equal(defaults.sessionPartition, 'persist:omc');

    const localDev = resolveDesktopConfig({ OMC_DESKTOP_URL: 'http://127.0.0.1:5173/library' });
    assert.equal(localDev.targetOrigin, 'http://127.0.0.1:5173');
    assert.equal(localDev.isLoopback, true);
  });

  it('拒绝公网明文 HTTP、含凭据 URL 与非法地址', () => {
    assert.throws(
      () => resolveDesktopConfig({ OMC_DESKTOP_URL: 'http://webkk.xyz' }),
      /HTTPS/,
    );
    assert.throws(
      () => resolveDesktopConfig({ OMC_DESKTOP_URL: 'https://user:pass@webkk.xyz' }),
      /账号或密码/,
    );
    assert.throws(
      () => resolveDesktopConfig({ OMC_DESKTOP_URL: 'not-a-url' }),
      /合法的 URL/,
    );
  });
});

describe('desktop security', () => {
  const origin = 'https://webkk.xyz';

  it('精确区分同源导航与可外跳链接，拦截危险协议', () => {
    assert.equal(isSameOriginUrl('https://webkk.xyz/library', origin), true);
    assert.equal(isSameOriginUrl('https://evil.webkk.xyz/library', origin), false);
    assert.equal(isSameOriginUrl('http://webkk.xyz/library', origin), false);

    assert.equal(isSafeExternalUrl('https://github.com/open-music-club', origin), true);
    assert.equal(isSafeExternalUrl('https://webkk.xyz/discover', origin), false);
    assert.equal(isSafeExternalUrl('file:///etc/passwd', origin), false);
    assert.equal(isSafeExternalUrl('javascript:alert(1)', origin), false);
    assert.equal(isSafeExternalUrl('data:text/html,hi', origin), false);
  });

  it('麦克风权限仅对目标站点同源音频放行，拒绝摄像头与跨源/越权请求', () => {
    assert.deepEqual(
      evaluatePermission({
        permission: 'media',
        requestingOrigin: origin,
        targetOrigin: origin,
        details: { mediaTypes: ['audio'] },
      }),
      { allowed: true, needsMicrophoneAccess: true },
    );

    assert.deepEqual(
      evaluatePermission({
        permission: 'media',
        requestingOrigin: origin,
        targetOrigin: origin,
        details: { mediaType: 'audio' },
      }),
      { allowed: true, needsMicrophoneAccess: true },
    );

    // 明确拒绝摄像头与音视频混合请求
    assert.deepEqual(
      evaluatePermission({
        permission: 'media',
        requestingOrigin: origin,
        targetOrigin: origin,
        details: { mediaTypes: ['video'] },
      }),
      { allowed: false, needsMicrophoneAccess: false },
    );
    assert.deepEqual(
      evaluatePermission({
        permission: 'media',
        requestingOrigin: origin,
        targetOrigin: origin,
        details: { mediaTypes: ['audio', 'video'] },
      }),
      { allowed: false, needsMicrophoneAccess: false },
    );

    // 非同源域名一律拒绝
    assert.deepEqual(
      evaluatePermission({
        permission: 'media',
        requestingOrigin: 'https://other.example',
        targetOrigin: origin,
        details: { mediaTypes: ['audio'] },
      }),
      { allowed: false, needsMicrophoneAccess: false },
    );

    // 剪贴板写入仅限同源；其他无关硬件/定位权限一律拒绝
    assert.deepEqual(
      evaluatePermission({
        permission: 'clipboard-sanitized-write',
        requestingOrigin: origin,
        targetOrigin: origin,
      }),
      { allowed: true, needsMicrophoneAccess: false },
    );
    for (const denied of ['geolocation', 'notifications', 'usb', 'midi', 'openExternal']) {
      assert.deepEqual(
        evaluatePermission({
          permission: denied,
          requestingOrigin: origin,
          targetOrigin: origin,
        }),
        { allowed: false, needsMicrophoneAccess: false },
        denied,
      );
    }
  });

  it('清洗上报的播放状态并校验媒体命令白名单', () => {
    const cleaned = sanitizePlaybackState({
      title: '  起风了\r\n测试\t曲目  ',
      artist: 'A'.repeat(120),
      playing: 1,
      canPrevious: true,
      canNext: false,
    });
    assert.equal(cleaned.title, '起风了 测试 曲目');
    assert.equal(cleaned.artist.length, 80);
    assert.equal(cleaned.playing, true);
    assert.equal(cleaned.canPrevious, true);
    assert.equal(cleaned.canNext, false);

    assert.equal(isValidMediaCommand('toggle'), true);
    assert.equal(isValidMediaCommand('previous'), true);
    assert.equal(isValidMediaCommand('next'), true);
    assert.equal(isValidMediaCommand('quit'), false);
  });
});

describe('desktop window state', () => {
  it('持久化窗口大小与可见位置，并过滤超出当前屏幕的坐标和损坏文件', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omc-desktop-test-'));
    try {
      const stateFile = path.join(tmpDir, 'window-state.json');
      const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];

      saveWindowState(stateFile, { x: 120, y: 80, width: 1400, height: 900 }, false);
      assert.deepEqual(loadWindowState(stateFile, displays), {
        x: 120,
        y: 80,
        width: 1400,
        height: 900,
        maximized: false,
      });

      // 外接屏幕拔掉后，屏幕外坐标被丢弃但保留尺寸
      saveWindowState(stateFile, { x: 3200, y: 120, width: 1100, height: 700 }, true);
      assert.deepEqual(loadWindowState(stateFile, displays), {
        width: 1100,
        height: 700,
        maximized: true,
      });

      // 坏 JSON 退回默认尺寸
      fs.writeFileSync(stateFile, '{invalid-json', 'utf8');
      assert.deepEqual(loadWindowState(stateFile, displays), {
        width: DEFAULT_WINDOW_STATE.width,
        height: DEFAULT_WINDOW_STATE.height,
        maximized: false,
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
