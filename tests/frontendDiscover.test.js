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
  it('大封套的正面、斜转和抽出角点都留在画布内', async () => {
    const { fitShelfProjection } =
      await import('../frontend/src/features/discover/recommend-shelf-scene.ts');
    const cameraDistance = 960;
    const height = 680;
    const scale = 130;
    const model = { x: 5.02, y: 3.7, z: 0.7 };
    for (const [y, z, turn] of [
      [68, 0, 0],
      [82, -105, 1.32],
      [82, -105, -1.32],
      [68, 110, 0.62],
      [-68, 110, 0.62],
      [0, 360, 1.32],
    ]) {
      const fitted = fitShelfProjection(y, z, turn, scale, cameraDistance, height, model);
      const edgeDepth =
        fitted.z +
        (model.x * scale * Math.abs(Math.sin(turn))) / 2 +
        (model.z * scale * Math.abs(Math.cos(turn))) / 2;
      const projectedEdge =
        ((Math.abs(fitted.y) + (model.y * scale) / 2) * cameraDistance) /
        (cameraDistance - edgeDepth);
      assert.ok(projectedEdge <= height / 2 - 20 + 1e-7);
    }
    assert.deepEqual(fitShelfProjection(0, 0, 0, 90, cameraDistance, height, model), {
      y: 0,
      z: 0,
    });
  });

  it('合辑按来源和曲目 ID 去重，跨来源同 ID 仍可播放或入队', async () => {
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
              genres: [
                { key: 'pop', label: '流行', tracks: [netease, genreTrack, netease, uploaded] },
              ],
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
      assert.equal(h.query('[data-discover-section]'), null);
      await h.click('[data-discover-album="latest"]');
      const cover = h.require('[data-discover-section="latest"] img');
      assert.equal(cover.getAttribute('src'), '/images/album-placeholder-01.svg');
      await h.click('[data-discover-play="local:8"]');
      await h.click('[data-discover-album="pop"]');
      assert.equal(h.query('[data-discover-section="latest"]'), null);
      await h.click('[data-discover-section="pop"] [data-discover-enqueue="local:9"]');
      await h.click('[data-discover-play-album]');
      assert.deepEqual(plays, [uploaded]);
      assert.deepEqual(queue, [genreTrack]);
      assert.deepEqual(playlists, [[netease, genreTrack, uploaded]]);
    });
  });

  it('直接展示六张合辑，将换批和播放保留在各自的曲目面板', async () => {
    let loads = 0;
    await withReactHarness(async (h) => {
      await render(h, {
        client: {
          load: async () => {
            loads += 1;
            return feed({
              latest: [track('local', 1)],
              forYou: [track('netease', 1)],
              genres: ['pop', 'rock', 'jazz', 'folk'].map((key) => ({
                key,
                label: key,
                tracks: [],
              })),
            });
          },
        },
      });
      const albums = () =>
        [...h.require('[aria-label="推荐合辑"]').querySelectorAll('[data-discover-album]')].map(
          (album) => album.dataset.discoverAlbum,
        );
      assert.deepEqual(albums(), ['latest', 'for-you', 'pop', 'rock', 'jazz', 'folk']);
      await h.click('[data-discover-album="latest"]');
      assert.ok(h.require('[data-discover-song]'));
      assert.equal(h.query('[data-discover-group]'), null);
      assert.equal(h.query('[data-discover-play-all]'), null);
      assert.equal(h.query('[data-discover-guess-refresh]'), null);
      await h.click('[data-discover-album="for-you"]');
      assert.equal(h.query('[data-discover-section="latest"]'), null);
      assert.ok(h.require('[data-discover-guess-refresh]'));
      assert.deepEqual(albums(), ['latest', 'for-you', 'pop', 'rock', 'jazz', 'folk']);
      assert.equal(loads, 1);
    });
  });

  it('猜你喜欢换批在客户端轮转，播放本辑交付本批曲目', async () => {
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
      await h.click('[data-discover-album="for-you"]');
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
      await h.click('[data-discover-play-album]');
      assert.deepEqual(playlists, [['local:7', 'local:8']]);
      await h.click('[data-discover-guess-refresh]');
      assert.equal(displayed()[0], 'local:1');
      assert.equal(loadCount, 1);
    });
  });

  it('候选不足时保留当前曲目，并显示简明反馈', async () => {
    await withReactHarness(async (h) => {
      await render(h, { client: { load: async () => feed({ forYou: [track('local', 1)] }) } });
      await h.click('[data-discover-album="for-you"]');
      await h.click('[data-discover-guess-refresh]');
      assert.match(h.require('[data-discover-status]').textContent, /推荐曲目不足/);
      assert.ok(h.require('[data-discover-song="local:1"]'));
      await h.click('[data-discover-album="latest"]');
      assert.match(h.require('[data-discover-section="latest"]').textContent, /没有上传歌曲/);
      await h.click('[data-discover-album="latest"]');
      assert.equal(h.query('[data-discover-section]'), null);
    });
  });

  it('等待其余曲风时可打开和入队，插入合辑后保留当前合辑', async () => {
    const loading = Promise.withResolvers();
    let publish;
    const queued = [];
    const client = {
      load: (_signal, onProgress) => {
        publish = onProgress;
        return loading.promise;
      },
    };
    const selected = track('netease', 31);
    const jazz = { key: 'jazz', label: '爵士', tracks: [selected] };
    const pop = { key: 'pop', label: '流行', tracks: [track('netease', 12)] };
    await withReactHarness(async (h) => {
      await render(h, { client, enqueue: (item) => queued.push(item) });
      await h.React.act(async () => publish(feed({ genres: [jazz] })));
      assert.match(h.require('[data-discover-status]').textContent, /正在更新推荐/);
      await h.click('[data-discover-album="jazz"]');
      await h.click('[data-discover-enqueue="netease:31"]');
      assert.deepEqual(queued, [selected]);

      await h.React.act(async () => publish(feed({ genres: [pop, jazz] })));
      assert.equal(h.require('[data-centered="true"]').dataset.discoverAlbum, 'jazz');
      assert.ok(h.require('[data-discover-section="jazz"] [data-discover-song="netease:31"]'));
      assert.ok(h.require('[data-discover-album="pop"]'));

      await h.React.act(async () => loading.resolve(feed({ genres: [pop, jazz] })));
      assert.equal(h.require('[data-discover-status]').textContent, '');
    });
  });

  it('离开面板时取消请求，忽略旧请求晚于新请求送达的结果', async () => {
    const pending = [];
    const client = {
      load: (signal, publish) =>
        new Promise((resolve) => {
          pending.push({ signal, publish, resolve });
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
      await h.React.act(async () => {
        const obsolete = feed({ latest: [track('local', 1, { title: '已取消结果' })] });
        pending[0].publish(obsolete);
        pending[0].resolve(obsolete);
      });
      await h.flush();
      await h.click('[data-discover-album="latest"]');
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
      assert.equal(h.query('[data-discover-play-album]'), null);
      await h.click('[data-discover-retry]');
      await h.click('[data-discover-album="latest"]');
      assert.ok(h.require('[data-discover-song="local:1"]'));
      await h.click('[data-discover-play-album]');
      assert.equal(h.require('[data-discover-status]').textContent, '这张合辑暂时无法播放。');
    });
  });
});
