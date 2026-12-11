const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { withReactHarness } = require('./helpers/reactHarness.js');

const TRACK = {
  key: 'local:8',
  kind: 'song',
  source: 'local',
  sourceId: '8',
  title: '测试歌曲',
  artist: '测试歌手',
  album: '测试专辑',
  coverUrl: '',
  duration: '2:00',
  year: '',
  description: '',
};
const MESSAGE = {
  id: 1,
  content: '一起听歌',
  nickname: '测试成员',
  kind: 'text',
  mine: false,
  positionMs: 5000,
  mediaUrl: null,
  mediaDurationMs: 0,
};
const ROOT = '/api/me/danmaku';

async function render(h, props, key) {
  const { default: PlayerDanmaku } =
    await import('../frontend/src/features/player/danmaku/PlayerDanmaku.tsx');
  await h.render(
    h.React.createElement(PlayerDanmaku, {
      track: TRACK,
      positionMs: 5000,
      durationMs: 120000,
      paused: false,
      ...props,
      key,
    }),
  );
}

function client(overrides = {}) {
  return {
    list: async () => [],
    send: async (draft) => ({ ...MESSAGE, ...draft, mine: true }),
    remove: async () => {},
    ...overrides,
  };
}

describe('播放进度弹幕客户端', () => {
  it('使用同源媒体地址，区分文本和文件发送，并在修改前取 CSRF 令牌', async () => {
    const { createDanmakuClient } = await import('../frontend/src/services/music/danmaku.ts');
    const requests = [];
    const media = {
      ...MESSAGE,
      id: 4,
      kind: 'voice',
      mediaUrl: `${ROOT}/4/media`,
      mediaDurationMs: 2300,
    };
    const api = createDanmakuClient(async (url, options) => {
      requests.push({ url, options });
      if (url.includes('csrf-token'))
        return { ok: true, status: 200, json: async () => ({ csrfToken: 'token' }) };
      if (options.method === 'POST')
        return { ok: true, status: 201, json: async () => ({ message: media }) };
      if (options.method === 'DELETE') return { ok: true, status: 204 };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          messages: [
            MESSAGE,
            media,
            { ...media, id: 5, mediaUrl: `https://outside.example${ROOT}/5/media` },
            { ...media, id: 6, mediaUrl: `${ROOT}/4/media` },
          ],
        }),
      };
    });
    const reference = { source: 'local', sourceId: '8' };
    const signal = new AbortController().signal;
    const found = await api.list(reference, 5000, signal);
    assert.equal(requests[0].url, `${ROOT}?source=local&sourceId=8&positionMs=5000`);
    assert.equal(requests[0].options.signal, signal);
    assert.deepEqual(
      found.map(({ mediaUrl }) => mediaUrl),
      [null, `${ROOT}/4/media`, null, null],
    );

    const text = { ...reference, kind: 'text', positionMs: 5000, content: '弹幕文字' };
    await api.send(text, signal);
    const recording = new File(['wav'], '录音.wav', { type: 'audio/wav' });
    await api.send({ ...text, kind: 'voice', file: recording }, signal);
    await api.remove(4, signal);
    const writes = requests.filter(({ options }) => ['POST', 'DELETE'].includes(options.method));
    assert.equal(writes.length, 3);
    assert.equal(requests.filter(({ url }) => url.includes('csrf-token')).length, 3);
    for (const { options } of writes) {
      assert.equal(options.headers['X-CSRF-Token'], 'token');
      assert.equal(options.credentials, 'same-origin');
      assert.equal(options.cache, 'no-store');
    }
    assert.equal(writes[0].options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(writes[0].options.body), text);
    assert.equal(writes[1].options.headers['Content-Type'], undefined);
    assert.equal(writes[1].options.body.get('sourceId'), '8');
    assert.equal(writes[1].options.body.get('positionMs'), '5000');
    assert.equal(writes[1].options.body.get('file').name, '录音.wav');
    assert.equal(writes[2].url, `${ROOT}/4`);
  });
});

describe('展开播放器弹幕', () => {
  it('初始折叠；只显示播放位置附近的弹幕，保留显隐和类型屏蔽', async () => {
    const image = { ...MESSAGE, id: 2, kind: 'image', mediaUrl: `${ROOT}/2/media` };
    const future = { ...MESSAGE, id: 3, positionMs: 5200 };
    const api = client({ list: async () => [MESSAGE, image, future] });

    await withReactHarness(async (h) => {
      await render(h, { client: api });
      assert.equal(h.require('[data-player-dm-toggle]').getAttribute('aria-expanded'), 'false');
      assert.equal(h.query('[data-player-dm-form]'), null);
      await h.until(() => h.query('[data-player-dm-flight="2"]'));
      assert.equal(h.query('[data-player-dm-flight="3"]'), null);

      await h.click('[data-player-dm-toggle]');
      await h.click('[data-player-dm-filter="image"]');
      assert.equal(h.query('[data-player-dm-flight="2"]'), null);
      assert.equal(h.query('[data-player-dm-message="2"]'), null);
      await h.click('[data-player-dm-visibility]');
      assert.equal(h.query('[data-player-dm-flight]'), null);
      assert.ok(h.require('[data-player-dm-message="1"]'));
      await h.click('[data-player-dm-visibility]');
      await render(h, { client: api, positionMs: 5200, paused: true });
      assert.ok(h.require('[data-player-dm-flight="3"]'));
      assert.equal(h.require('[data-player-dm-wall]').getAttribute('data-paused'), 'true');
    });
  });

  it('发送文字后关联当前进度并可撤回，其他人的弹幕不展示撤回操作', async () => {
    const sent = [];
    const removed = [];
    const api = client({
      list: async () => [MESSAGE],
      send: async (draft) => {
        sent.push(draft);
        return {
          ...MESSAGE,
          id: 7,
          content: draft.content,
          positionMs: draft.positionMs,
          mine: true,
        };
      },
      remove: async (id) => {
        removed.push(id);
      },
    });

    await withReactHarness(async (h) => {
      await render(h, { client: api, positionMs: 5175.9 });
      await h.click('[data-player-dm-toggle]');
      await h.until(() => h.query('[data-player-dm-message="1"]'));
      assert.equal(h.query('[data-player-dm-delete="1"]'), null);
      await h.input('[data-player-dm-content]', ' 这一句好听 ');
      await h.submit('[data-player-dm-form]');
      assert.deepEqual(sent, [
        { source: 'local', sourceId: '8', positionMs: 5175, kind: 'text', content: '这一句好听' },
      ]);
      assert.equal(h.require('[data-player-dm-content]').value, '');
      assert.match(h.require('[data-player-dm-message="7"]').textContent, /这一句好听/);
      await h.click('[data-player-dm-delete="7"]');
      assert.deepEqual(removed, [7]);
      assert.equal(h.query('[data-player-dm-message="7"]'), null);
    });
  });

  it('支持静态图片和 WAV 附件，语音提供手动播放控件，发送后清空选择', async () => {
    const sent = [];
    const api = client({
      send: async (draft) => {
        sent.push(draft);
        const id = sent.length + 10;
        return {
          ...MESSAGE,
          id,
          content: draft.content,
          kind: draft.kind,
          mine: true,
          mediaUrl: `${ROOT}/${id}/media`,
          mediaDurationMs: draft.kind === 'voice' ? 2500 : 0,
        };
      },
    });
    await withReactHarness(async (h) => {
      await render(h, { client: api });
      await h.click('[data-player-dm-toggle]');
      async function pick(kind, name, type) {
        const select = h.require('[data-player-dm-kind]');
        await h.React.act(async () => {
          select.value = kind;
          select.dispatchEvent(new h.window.Event('change', { bubbles: true }));
        });
        const input = h.require('[data-player-dm-file]');
        const file = new h.window.File(['测试文件'], name, { type });
        Object.defineProperty(input, 'files', { value: { item: () => file }, configurable: true });
        await h.React.act(async () => {
          input.dispatchEvent(new h.window.Event('change', { bubbles: true }));
        });
        assert.match(
          h.require('[data-player-dm-selected]').textContent,
          new RegExp(name.split('.')[0]),
        );
        await h.submit('[data-player-dm-form]');
        assert.equal(h.query('[data-player-dm-selected]'), null);
      }
      await pick('image', '封面.png', 'image/png');
      assert.equal(
        h.require('[data-player-dm-message="11"] img').getAttribute('src'),
        `${ROOT}/11/media`,
      );
      await pick('voice', '录音.wav', 'audio/wav');
      const audio = h.require('[data-player-dm-audio="12"]');
      assert.equal(audio.controls, true);
      assert.equal(audio.autoplay, false);
      assert.equal(audio.getAttribute('src'), `${ROOT}/12/media`);
      assert.deepEqual(
        sent.map(({ kind, file }) => [kind, file.name]),
        [
          ['image', '封面.png'],
          ['voice', '录音.wav'],
        ],
      );
    });
  });

  it('拖动与换歌清理旧请求，忽略迟到的窗口结果', async () => {
    const requests = [];
    const api = client({
      list: (track, positionMs, signal) =>
        new Promise((resolve) => {
          requests.push({ track, positionMs, signal, resolve });
        }),
    });
    await withReactHarness(async (h) => {
      await render(h, { client: api }, 'local:8');
      await h.until(() => requests.length === 1);
      await render(h, { client: api, positionMs: 26000 }, 'local:8');
      assert.equal(requests[0].signal.aborted, true);
      await h.until(() => requests.length === 2);
      await render(
        h,
        { client: api, track: { ...TRACK, key: 'netease:8', source: 'netease' } },
        'netease:8',
      );
      assert.equal(requests[1].signal.aborted, true);
      await h.until(() => requests.length === 3);
      assert.deepEqual(requests[2].track, { source: 'netease', sourceId: '8' });
      requests[2].resolve([{ ...MESSAGE, id: 10 }]);
      await h.flush();
      requests[0].resolve([MESSAGE]);
      requests[1].resolve([{ ...MESSAGE, id: 4 }]);
      await h.flush();
      assert.ok(h.require('[data-player-dm-flight="10"]'));
      assert.equal(h.query('[data-player-dm-flight="1"]'), null);
      assert.equal(h.query('[data-player-dm-flight="4"]'), null);
    });
  });
});
