const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { withReactHarness } = require('./helpers/reactHarness');

function frontendModule(relativePath) {
  return pathToFileURL(path.resolve(__dirname, '../frontend/src', relativePath)).href;
}

const FETCH_OK = {
  ok: true,
  status: 200,
  async json() {
    return {};
  },
};

describe('音乐盲盒前端数据适配', () => {
  it('盲盒曲目与搜索页共用播放模型，封面走白名单，时长缺省回退', async () => {
    const { toBlindBoxSong } = await import(frontendModule('services/music/blind-box.ts'));
    const song = toBlindBoxSong({
      key: 'netease:song:11',
      source: 'netease',
      sourceId: '11',
      title: '十年',
      artist: '陈奕迅',
      album: '黑·白·灰',
      coverUrl: 'http://p1.music.126.net/cover.jpg',
      durationMs: 205000,
      duration: '3:25',
      style: 'pop',
      styleLabel: '流行',
    });
    assert.equal(song.kind, 'song');
    assert.equal(song.key, 'netease:11');
    const { MusicQueue } = await import(frontendModule('features/queue/model.ts'));
    const queue = new MusicQueue();
    queue.restore([{ ...song, key: 'netease:11', title: '从个人队列恢复' }]);
    queue.add(song);
    assert.deepEqual(
      queue.items.map((item) => item.title),
      ['从个人队列恢复'],
    );
    assert.equal(song.coverUrl, 'https://p1.music.126.net/cover.jpg');
    assert.equal(song.duration, '3:25');
    assert.match(song.description, /流行/);

    const local = toBlindBoxSong({
      key: 'local:7',
      source: 'local',
      sourceId: '7',
      title: '站内歌曲',
      artist: '',
      album: '',
      coverUrl: 'javascript:alert(1)',
      durationMs: 0,
      duration: '',
      style: 'jazz',
      styleLabel: '爵士',
    });
    assert.equal(local.artist, '未知艺术家');
    assert.equal(local.album, '未归档');
    assert.match(local.coverUrl, /album-placeholder/);
    assert.equal(local.duration, '0:00');
  });

  it('客户端只发同源会话请求，写操作带 CSRF，错误按状态码脱敏', async () => {
    const { createBlindBoxClient, BlindBoxError } = await import(
      frontendModule('services/music/blind-box.ts')
    );
    const requests = [];
    const client = createBlindBoxClient(async (url, options = {}) => {
      requests.push({ url, ...options });
      if (String(url).includes('csrf-token')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { csrfToken: 'token-1' };
          },
        };
      }
      if (String(url).includes('draw'))
        return {
          ok: false,
          status: 409,
          async json() {
            return { message: 'x' };
          },
        };
      return String(url).includes('/styles')
        ? { ...FETCH_OK, json: async () => ({ styles: [], total: 0 }) }
        : FETCH_OK;
    });
    await client.styles();
    await assert.rejects(client.favorites(), /服务器响应异常/);
    await assert.rejects(client.draw('all', 3), (error) => {
      assert.ok(error instanceof BlindBoxError);
      assert.equal(error.status, 409);
      assert.doesNotMatch(error.message, /x/);
      assert.match(error.message, /曲库|抽取/);
      return true;
    });
    const draw = requests.find((entry) => entry.url.includes('draw'));
    assert.equal(draw.url, '/api/me/blind-box/draw');
    assert.equal(draw.method, 'POST');
    assert.equal(draw.credentials, 'same-origin');
    assert.equal(draw.cache, 'no-store');
    assert.deepEqual(JSON.parse(draw.body), { style: 'all', count: 3 });
    assert.equal(draw.headers['X-CSRF-Token'], 'token-1');
    const styles = requests.find((entry) => entry.url.includes('styles'));
    assert.equal(styles.method, 'GET');
    assert.equal(
      requests.filter((entry) => entry.url.includes('csrf-token')).length,
      1,
      'GET 请求不应取 CSRF',
    );
  });
});

const STYLES = {
  styles: [
    { key: 'all', label: '全部', count: 12 },
    { key: 'pop', label: '流行', count: 4 },
    { key: 'jazz', label: '爵士', count: 0 },
  ],
  total: 12,
};

const BOX_TRACK = {
  key: 'local:8',
  source: 'local',
  sourceId: '8',
  title: '<img src=x onerror=alert(1)>',
  artist: '隔离歌手',
  album: '测试专辑',
  coverUrl: 'javascript:alert(1)',
  durationMs: 65000,
  duration: '1:05',
  style: 'pop',
  styleLabel: '流行',
};

function box(overrides = {}) {
  return {
    id: 7,
    style: 'pop',
    styleLabel: '流行',
    trackCount: 1,
    createdAt: '2026-10-27 12:00:00',
    favorited: false,
    tracks: [BOX_TRACK],
    ...overrides,
  };
}

function client(overrides = {}) {
  return {
    styles: async () => STYLES,
    favorites: async () => ({ boxes: [], total: 0 }),
    ranking: async () => ({ entries: [], styleLabel: '流行', metric: 'favorite' }),
    draw: async () => box(),
    box: async () => box(),
    favorite: async () => box({ favorited: true }),
    unfavorite: async () => box({ favorited: false }),
    ...overrides,
  };
}

async function mount(h, api, props = {}) {
  const { BlindBoxPage } = await import(frontendModule('features/blind-box/BlindBoxPage.tsx'));
  await h.render(h.React.createElement(BlindBoxPage, { active: true, client: api, ...props }));
}

describe('音乐盲盒 React 页面', () => {
  it('首屏只有每箱数量与抽取入口，曲库数量来自接口', async () => {
    await withReactHarness(async (h) => {
      await mount(h, client());
      assert.equal(h.query('[data-blind-box-page]').hidden, false);
      // 分类条上长期为 0 的风格标签已移除，抽取直接覆盖整个曲库。
      assert.equal(h.query('[data-blind-box-style]'), null);
      assert.match(h.require('[data-blind-box-pool]').textContent, /曲库 12 首/);
      assert.equal(h.require('[data-blind-box-count="3"]').getAttribute('aria-pressed'), 'true');
      assert.match(h.require('[data-blind-box-hint]').textContent, /封面轨道/);
      assert.ok(h.require('[data-blind-box-draw]'));
      assert.ok(h.require('[data-blind-box-tab="ranking"]'));
      assert.doesNotMatch(h.document.body.innerHTML, /undefined/);
    });
  });

  it('收藏与榜单空态有可读文案，首屏还没有抽取结果', async () => {
    await withReactHarness(async (h) => {
      await mount(h, client());
      assert.match(h.require('[data-blind-box-panel-body]').textContent, /还没有收藏的盲盒/);
      assert.equal(h.query('[data-blind-box-card]'), null);
      await h.click('[data-blind-box-tab="ranking"]');
      assert.match(h.require('[data-blind-box-panel-body]').textContent, /榜单还没有数据/);
      assert.equal(h.require('[data-blind-box-metric-bar]').hidden, false);
    });
  });

  it('抽取后渲染卡片并转义标题，收藏按钮切换为已收藏', async () => {
    await withReactHarness(async (h) => {
      await mount(h, client());
      await h.click('[data-blind-box-draw]');
      assert.ok(h.require('[data-blind-box-result]'));
      const card = h.require('[data-blind-box-card="local:8"]');
      // 标题里的标签只能作为文本出现，不能变成真实节点。
      assert.match(card.textContent, /<img src=x onerror=alert\(1\)>/);
      assert.equal(card.querySelectorAll('img[src="x"]').length, 0);
      assert.equal(
        card.querySelector('img').getAttribute('src'),
        '/images/album-placeholder-01.svg',
      );
      assert.match(h.require('[data-blind-box-save]').textContent, /收藏这个盲盒/);
      await h.click('[data-blind-box-save]');
      assert.equal(h.require('[data-blind-box-save]').getAttribute('aria-pressed'), 'true');
      assert.match(h.require('[data-blind-box-save]').textContent, /已收藏/);
    });
  });

  it('抽取失败显示脱敏文案，并给出上传入口而不是上游报错', async () => {
    await withReactHarness(async (h) => {
      let navigated = false;
      const { BlindBoxError } = await import(frontendModule('services/music/blind-box.ts'));
      await mount(
        h,
        client({
          draw: async () => {
            throw new BlindBoxError('曲库里还没有可以抽取的歌曲', 409);
          },
        }),
        {
          onNavigateUpload: () => {
            navigated = true;
          },
        },
      );
      await h.click('[data-blind-box-draw]');
      const hint = h.require('[data-blind-box-hint]').textContent;
      assert.match(hint, /曲库/);
      assert.doesNotMatch(hint, /sqlite|\/data\/|Error:/);
      await h.click('[data-blind-box-upload]');
      assert.equal(navigated, true);
    });
  });

  it('已下架的收藏曲目保留在历史里，播放及批量入队只使用可用曲目', async () => {
    const netease = {
      ...BOX_TRACK,
      key: 'netease:song:8',
      source: 'netease',
      title: '网易云歌曲',
      coverUrl: 'https://p1.music.126.net/example.jpg',
    };
    const received = [];
    await withReactHarness(async (h) => {
      const saved = {
        id: 7,
        style: 'all',
        styleLabel: '全部',
        trackCount: 2,
        createdAt: '2026-10-27 12:00:00',
        favoritedAt: '2026-10-27 12:24:00',
        covers: ['https://unknown.example/cover.jpg'],
        titles: ['已删除歌曲', netease.title],
      };
      await mount(
        h,
        client({
          favorites: async () => ({ boxes: [saved], total: 1 }),
          box: async () =>
            box({
              favorited: true,
              trackCount: 2,
              tracks: [{ ...BOX_TRACK, title: '已删除歌曲', available: false }, netease],
            }),
        }),
        {
          play: async (track) => {
            received.push(['play', track.key]);
          },
          enqueue: (track) => {
            received.push(['enqueue', track.key]);
          },
        },
      );
      assert.equal(
        h.require('[data-blind-box-open="7"] img').getAttribute('src'),
        '/images/album-placeholder-01.svg',
      );
      await h.click('[data-blind-box-open="7"]');
      assert.match(h.require('[data-blind-box-card="local:8"]').textContent, /歌曲已下架/);
      assert.equal(h.require('[data-blind-box-play="local:8"]').disabled, true);
      assert.equal(h.require('[data-blind-box-enqueue="local:8"]').disabled, true);
      await h.click('[data-blind-box-queue-all]');
      await h.click('[data-blind-box-play="netease:song:8"]');
      assert.deepEqual(received, [
        ['enqueue', 'netease:8'],
        ['play', 'netease:8'],
      ]);
    });
  });

  it('抽取服务异常显示通用文案，不提供空曲库上传引导', async () => {
    await withReactHarness(async (h) => {
      await mount(
        h,
        client({
          draw: async () => {
            throw new Error('/private/音乐数据库');
          },
        }),
        {
          onNavigateUpload: () => assert.fail('不应进入上传页'),
        },
      );
      await h.click('[data-blind-box-draw]');
      assert.equal(h.require('[data-blind-box-hint]').textContent, '抽取失败，请稍后重试');
      assert.equal(h.query('[data-blind-box-upload]'), null);
    });
  });

  it('迟到的旧榜单响应不会覆盖当前排序的榜单', async () => {
    let releaseOld;
    const api = client({
      ranking: async (metric) => {
        if (metric === 'draw') {
          return {
            entries: [
              {
                rank: 1,
                key: 'netease:song:2',
                source: 'netease',
                sourceId: '2',
                title: '被狂抽的歌',
                artist: '热门歌手',
                coverUrl: null,
                style: 'jazz',
                styleLabel: '爵士',
                drawCount: 12,
                favoriteCount: 3,
              },
            ],
            styleLabel: '全部',
            metric,
          };
        }
        return new Promise((resolve) => {
          releaseOld = () =>
            resolve({
              entries: [
                {
                  rank: 1,
                  key: 'netease:song:1',
                  source: 'netease',
                  sourceId: '1',
                  title: '旧收藏榜',
                  artist: '流行歌手',
                  coverUrl: null,
                  style: 'pop',
                  styleLabel: '流行',
                  drawCount: 9,
                  favoriteCount: 9,
                },
              ],
              styleLabel: '全部',
              metric,
            });
        });
      },
    });
    await withReactHarness(async (h) => {
      await mount(h, api);
      await h.click('[data-blind-box-tab="ranking"]'); // 被收藏榜请求在途
      await h.click('[data-blind-box-metric="draw"]'); // 切到被抽取榜，立即返回
      assert.match(h.require('[data-blind-box-panel-body]').textContent, /被狂抽的歌/);
      releaseOld(); // 迟到的被收藏榜结果
      await h.flush();
      assert.match(h.require('[data-blind-box-panel-body]').textContent, /被狂抽的歌/);
      assert.doesNotMatch(h.require('[data-blind-box-panel-body]').textContent, /旧收藏榜/);
    });
  });

  it('后台榜单失败不会覆盖已切回的收藏列表与状态文案', async () => {
    let failRanking;
    const api = client({
      favorites: async () => ({
        boxes: [
          {
            id: 42,
            style: 'pop',
            styleLabel: '流行',
            trackCount: 5,
            createdAt: '2026-10-27 12:00:00',
            favoritedAt: '2026-10-27 12:24:00',
            covers: [],
            titles: ['晚风心里吹'],
          },
        ],
        total: 1,
      }),
      ranking: () =>
        new Promise((_resolve, reject) => {
          failRanking = () => reject(new Error('榜单读取失败'));
        }),
    });
    await withReactHarness(async (h) => {
      await mount(h, api);
      await h.click('[data-blind-box-tab="ranking"]'); // 榜单请求在途
      await h.click('[data-blind-box-tab="favorites"]'); // 切回收藏
      failRanking(); // 迟到的失败
      await h.flush();
      assert.match(h.require('[data-blind-box-panel-body]').textContent, /晚风心里吹/);
      assert.doesNotMatch(h.require('[data-blind-box-status]').textContent, /榜单/);
    });
  });
});

describe('盲盒唱片抽取机', () => {
  it('经过第十二个槽位后回到原位，抽取时唱片收回，位置跨圈连续', async () => {
    const { sleevePose } = await import(frontendModule('graphics/blind-box/selector.ts'));
    const idle = sleevePose(0, 0, 1, 0);
    assert.equal(idle.x, 0);
    assert.ok(idle.disc > sleevePose(0, 0, 1, 1).disc);
    assert.ok(idle.z > sleevePose(1, 0, 1, 0).z);
    for (let i = 0; i < 12; i++) {
      const { size, x, z } = sleevePose(i, 0, 1, 0);
      if (size > 0) assert.ok(Math.hypot(x, z) < 390, '封套中心应位于转盘内');
    }
    for (let i = 0; i < 12; i++) {
      assert.deepEqual(sleevePose(i, 0, 1, 0), sleevePose(i, 12, 1, 0));
      const before = sleevePose(i, 11.9999, 1, 0),
        after = sleevePose(i, 12.0001, 1, 0);
      if (before.size) assert.ok(Math.abs(before.x - after.x) < 0.1);
      assert.ok(Object.values(after).every(Number.isFinite));
    }
  });
  it('切换曲数后仅在抽取时发出一次请求，不自动播放或入队', async () => {
    await withReactHarness(async (h) => {
      const events = [];
      await mount(
        h,
        client({
          draw: async (style, count) => {
            events.push([style, count]);
            return box();
          },
        }),
        {
          play: () => events.push('播放'),
          enqueue: () => events.push('入队'),
        },
      );
      assert.equal(h.require('[data-blind-box-machine]').getAttribute('aria-hidden'), 'true');
      for (const value of [1, 5]) {
        await h.click('[data-blind-box-count="' + value + '"]');
        assert.equal(
          h.require('[data-blind-box-count="' + value + '"]').getAttribute('aria-pressed'),
          'true',
        );
      }
      assert.deepEqual(events, []);
      await h.click('[data-blind-box-draw]');
      assert.deepEqual(events, [['all', 5]]);
      await h.click('[data-blind-box-play="local:8"]');
      await h.click('[data-blind-box-enqueue="local:8"]');
      assert.deepEqual(events, [['all', 5], '播放', '入队']);
    });
  });
});

describe('我的盲盒左滑移除', () => {
  it('区间内跟手，越界阻力递增，长距离拖动仍有上限', async () => {
    const { resistSwipe } = await import(frontendModule('features/blind-box/FavoriteRow.tsx'));
    assert.equal(resistSwipe(0), 0);
    assert.equal(resistSwipe(-48), -48);
    assert.equal(resistSwipe(-84), -84);
    assert.ok(resistSwipe(-98) < -84);
    assert.ok(resistSwipe(-98) - resistSwipe(-112) < -84 - resistSwipe(-98));
    assert.ok(resistSwipe(-1000) >= -98);
    assert.ok(resistSwipe(1000) <= 14);
  });

  it('键盘展开不会开箱，取消收藏失败时保留该行，可重试移除', async () => {
    await withReactHarness(async (h) => {
      let calls = 0;
      let complete;
      const pending = new Promise((resolve) => {
        complete = resolve;
      });
      const saved = {
        ...box(),
        titles: ['测试曲目'],
        covers: [],
        favoritedAt: '2026-12-12 05:10:00',
      };
      await mount(
        h,
        client({
          favorites: async () => ({ boxes: calls < 2 ? [saved] : [], total: calls < 2 ? 1 : 0 }),
          unfavorite: async (id) => {
            assert.equal(id, 7);
            if (++calls === 1) throw new Error('失败');
            await pending;
            return box();
          },
        }),
      );
      const opener = h.require('[data-blind-box-open="7"]');
      const remove = h.require('[data-blind-box-unfavorite="7"]');
      const key = async (target, value) => {
        await h.React.act(async () =>
          target.dispatchEvent(
            new h.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: value }),
          ),
        );
      };
      await key(opener, 'ArrowLeft');
      assert.equal(h.document.activeElement, remove);
      assert.equal(remove.closest('li').dataset.revealed, 'true');
      assert.equal(h.query('[data-blind-box-card]'), null);
      await key(remove, 'Escape');
      assert.equal(h.document.activeElement, opener);
      assert.equal(remove.closest('li').dataset.revealed, 'false');
      assert.equal(calls, 0);
      for (let i = 1; i <= 2; i++) {
        await key(opener, 'ArrowLeft');
        await h.click('[data-blind-box-unfavorite="7"]');
        assert.equal(calls, i);
        if (i === 1) {
          assert.equal(h.document.activeElement, opener);
          assert.equal(h.query('[data-blind-box-open="7"]'), opener);
          assert.match(h.require('[data-blind-box-status]').textContent, /失败/);
        }
      }
      assert.equal(remove.disabled, true);
      await h.React.act(async () => {
        remove.click();
        complete();
      });
      await h.flush();
      assert.equal(calls, 2);
      assert.equal(h.query('[data-blind-box-open="7"]'), null);
      assert.match(h.document.body.textContent, /还没有收藏的盲盒/);
    });
  });
});
