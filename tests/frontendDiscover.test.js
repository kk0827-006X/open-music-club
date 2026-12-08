const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { withReactHarness } = require('./helpers/reactHarness.js');

function track(source, sourceId, overrides = {}) {
  return {
    key: `${source}:${sourceId}`,
    kind: 'song',
    source,
    sourceId: String(sourceId),
    title: `歌曲 ${sourceId}`,
    artist: '测试歌手',
    album: '测试专辑',
    coverUrl: '',
    duration: '3:14',
    year: '',
    description: '',
    ...overrides,
  };
}

function feed(overrides = {}) {
  return { latest: [], forYou: [], genres: [], ...overrides };
}

async function render(harness, props) {
  const { default: RecommendView } =
    await import('../frontend/src/features/discover/RecommendView.tsx');
  return harness.render(harness.React.createElement(RecommendView, props));
}

describe('发现页推荐', () => {
  it('以页面顺序播放全部可见歌曲，以来源与曲目 ID 去重并保留跨来源同 ID 的歌曲', async () => {
    const uploaded = track('local', 8, { coverUrl: 'https://outside.example/cover.jpg' });
    const netease = track('netease', 8, { title: '网易云歌曲' });
    const genreTrack = track('local', 9);
    const plays = [];
    const queue = [];
    const playlists = [];
    await withReactHarness(async (h) => {
      await render(h, {
        client: {
          load: async () =>
            feed({
              latest: [uploaded],
              forYou: [{ ...uploaded, key: '旧格式:8' }, netease],
              genres: [{ key: 'pop', label: '流行', tracks: [netease, genreTrack] }],
            }),
        },
        play: async (item) => {
          plays.push(item);
        },
        enqueue: (item) => queue.push(item),
        playAll: async (items) => {
          playlists.push(items);
        },
      });
      const cover = h.require('[data-discover-section="latest"] img');
      assert.equal(cover.getAttribute('src'), '/images/album-placeholder-01.svg');
      await h.click('[data-discover-play="local:8"]');
      await h.click('[data-discover-genre="pop"] [data-discover-enqueue="local:9"]');
      await h.click('[data-discover-play-all]');
      assert.deepEqual(plays, [uploaded]);
      assert.deepEqual(queue, [genreTrack]);
      assert.deepEqual(playlists, [[uploaded, netease, genreTrack]]);
    });
  });

  it('猜你喜欢换批在客户端轮转，全部播放交付本批曲目', async () => {
    const forYou = Array.from({ length: 8 }, (_, index) => track('local', index + 1));
    let loadCount = 0;
    const playlists = [];
    await withReactHarness(async (h) => {
      await render(h, {
        client: {
          load: async () => {
            loadCount += 1;
            return feed({ forYou });
          },
        },
        playAll: async (items) => {
          playlists.push(items.map((item) => item.key));
        },
      });
      const displayed = () =>
        [
          ...h
            .require('[data-discover-section="for-you"]')
            .querySelectorAll('[data-discover-song]'),
        ].map((element) => element.getAttribute('data-discover-song'));
      assert.deepEqual(displayed(), [
        'local:1',
        'local:2',
        'local:3',
        'local:4',
        'local:5',
        'local:6',
      ]);
      await h.click('[data-discover-guess-refresh]');
      assert.deepEqual(displayed(), ['local:7', 'local:8']);
      await h.click('[data-discover-play-all]');
      assert.deepEqual(playlists, [['local:7', 'local:8']]);
      await h.click('[data-discover-guess-refresh]');
      assert.equal(displayed()[0], 'local:1');
      assert.equal(loadCount, 1);
    });
  });

  it('候选不足时保留当前曲目，并显示简明反馈', async () => {
    await withReactHarness(async (h) => {
      await render(h, { client: { load: async () => feed({ forYou: [track('local', 1)] }) } });
      await h.click('[data-discover-guess-refresh]');
      assert.match(h.require('[data-discover-status]').textContent, /推荐曲目不足/);
      assert.ok(h.require('[data-discover-song="local:1"]'));
      assert.match(h.require('[data-discover-section="latest"]').textContent, /没有上传歌曲/);
      assert.match(h.require('[aria-label="曲风推荐"]').textContent, /没有曲风推荐/);
    });
  });

  it('离开面板时取消请求，忽略旧请求晚于新请求送达的结果', async () => {
    const pending = [];
    const client = {
      load: (signal) =>
        new Promise((resolve) => {
          pending.push({ signal, resolve });
        }),
    };
    await withReactHarness(async (h) => {
      await render(h, { client });
      assert.match(h.require('[data-discover-status]').textContent, /正在加载/);
      await render(h, { client, active: false });
      assert.equal(pending[0].signal.aborted, true);
      assert.equal(h.require('[data-discover-recommend]').hidden, true);
      await render(h, { client, active: true });
      assert.equal(pending.length, 2);
      pending[1].resolve(feed({ latest: [track('local', 2, { title: '最新结果' })] }));
      await h.flush();
      pending[0].resolve(feed({ latest: [track('local', 1, { title: '已取消结果' })] }));
      await h.flush();
      assert.ok(h.require('[data-discover-song="local:2"]'));
      assert.equal(h.query('[data-discover-song="local:1"]'), null);
    });
  });

  it('读取失败不显示内部错误，重试能够恢复，播放失败也使用公开文案', async () => {
    let calls = 0;
    await withReactHarness(async (h) => {
      await render(h, {
        client: {
          load: async () => {
            if (++calls === 1) throw new Error('/private/内部存储');
            return feed({ latest: [track('local', 1)] });
          },
        },
        playAll: async () => {
          throw new Error('/private/播放凭据');
        },
      });
      assert.equal(h.require('[data-discover-status]').textContent, '推荐暂时无法加载。');
      assert.equal(h.require('[data-discover-play-all]').disabled, true);
      await h.click('[data-discover-retry]');
      assert.ok(h.require('[data-discover-song="local:1"]'));
      await h.click('[data-discover-play-all]');
      assert.equal(h.require('[data-discover-status]').textContent, '推荐曲目暂时无法播放。');
    });
  });
});
