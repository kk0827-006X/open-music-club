const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

function reply(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => data };
}

function localTrack(id, artist, title = `站内歌曲 ${id}`) {
  return {
    sourceId: String(id),
    title,
    artists: [{ name: artist }],
    album: { name: '站内专辑' },
    coverUrl: `/api/local/music/${id}/cover`,
    durationMs: 125000,
  };
}

function neteaseTrack(id, artist, cover) {
  return {
    id,
    name: `网易云歌曲 ${id}`,
    artists: [{ name: artist }],
    album: { name: '网易云专辑', picUrl: cover },
    duration: 125000,
  };
}

function recentTrack(sourceId, artist, playable = true) {
  return {
    ...localTrack(sourceId, artist),
    source: 'local',
    trackKey: `local:${sourceId}`,
    playable,
  };
}

function openUrl(url) {
  return new URL(url, 'https://club.example.com');
}

describe('发现页推荐数据', () => {
  it('所有来源宕机时报错，真正空库仍可正常渲染', async () => {
    const { createDiscoverClient } = await import('../frontend/src/services/music/discover.ts');
    const unavailable = createDiscoverClient(
      async () => reply({}, 502),
      async () => {
        throw new Error('隔离故障');
      },
    );
    await assert.rejects(unavailable.load(), /推荐暂时无法加载/);
    const empty = createDiscoverClient(
      async (url) =>
        openUrl(url).pathname === '/api/local/music'
          ? reply({ success: true, tracks: [] })
          : reply({ code: 200, data: { songs: [] } }),
      async () => [],
    );
    assert.deepEqual(await empty.load(), { latest: [], forYou: [], genres: [] });
  });

  it('保留站内上传顺序，按近期歌手排序且只请求预设曲风标签', async () => {
    const { createDiscoverClient } = await import('../frontend/src/services/music/discover.ts');
    const requests = [];
    const controller = new AbortController();
    const recent = [recentTrack(90, 'FAVOURITE'), recentTrack(91, '忽略歌手', false)];
    const client = createDiscoverClient(
      async (url, options) => {
        assert.equal(options.credentials, 'same-origin');
        assert.equal(options.signal, controller.signal);
        const target = openUrl(url);
        requests.push(target);
        if (target.pathname === '/api/local/music') {
          return reply({
            success: true,
            tracks: [
              localTrack(3, '其他歌手'),
              localTrack(2, 'Favourite'),
              localTrack(1, '忽略歌手'),
            ],
          });
        }
        assert.equal(target.pathname, '/api/netease/style/songs');
        assert.equal(target.searchParams.get('limit'), '10');
        return reply({
          code: 200,
          data: {
            songs: [
              neteaseTrack(2, '不同的歌曲', 'https://p1.music.126.net/2.jpg'),
              neteaseTrack(6, '忽略歌手', 'https://p1.music.126.net/6.jpg'),
            ],
          },
        });
      },
      async (signal) => {
        assert.equal(signal, controller.signal);
        return recent;
      },
    );
    const feed = await client.load(controller.signal);

    assert.deepEqual(
      feed.latest.map((song) => song.key),
      ['local:3', 'local:2', 'local:1'],
    );
    assert.deepEqual(
      feed.forYou.map((song) => song.key),
      ['local:2', 'netease:2', 'netease:6', 'local:3', 'local:1', 'local:90'],
    );
    assert.equal(
      feed.forYou.every((song) => song.kind === 'song'),
      true,
    );
    assert.deepEqual(
      feed.genres.map(({ key }) => key),
      ['pop', 'rock', 'jazz', 'folk'],
    );
    assert.deepEqual(
      requests
        .filter(({ pathname }) => pathname === '/api/netease/style/songs')
        .map(({ searchParams }) => searchParams.get('style')),
      ['pop', 'rock', 'jazz', 'folk'],
    );
  });

  it('各曲风独立降级，批量补封面并为换批保留至多三十首候选', async () => {
    const { createDiscoverClient } = await import('../frontend/src/services/music/discover.ts');
    const coverRequests = [];
    let nextId = 100;
    const client = createDiscoverClient(
      async (url) => {
        const target = openUrl(url);
        if (target.pathname === '/api/local/music') {
          return reply({ success: true, tracks: [localTrack(1, '本站歌手')] });
        }
        if (target.pathname === '/api/netease/song/detail') {
          const ids = target.searchParams.get('ids').split(',');
          coverRequests.push(ids);
          return reply({
            code: 200,
            songs: ids.map((id) => ({
              id,
              al: { id: 40, picUrl: `http://p1.music.126.net/${id}.jpg` },
            })),
          });
        }
        if (target.searchParams.get('style') === 'jazz') return reply({}, 502);
        return reply({
          code: 200,
          data: {
            songs: Array.from({ length: 12 }, () => neteaseTrack(nextId++, '网易云歌手')),
          },
        });
      },
      async () => {
        throw new Error('私人播放记录不可用');
      },
    );
    const feed = await client.load();
    assert.equal(feed.latest.length, 1);
    assert.equal(feed.forYou.length, 30);
    assert.deepEqual(
      feed.genres.map(({ key }) => key),
      ['pop', 'rock', 'folk'],
    );
    assert.equal(coverRequests.length, 1);
    assert.equal(coverRequests[0].length, 30);
    const [first] = feed.genres[0].tracks;
    assert.equal(first.coverUrl, 'https://p1.music.126.net/100.jpg');
    assert.equal(first.albumId, '40');
    assert.equal(first.duration, '2:05');
    assert.equal(feed.forYou[0].coverUrl, first.coverUrl);
  });

  it('使用现有近期播放客户端并在其他来源故障时保留可播历史', async () => {
    const { createDiscoverClient } = await import('../frontend/src/services/music/discover.ts');
    const calls = [];
    const client = createDiscoverClient(async (url, options) => {
      const target = openUrl(url);
      calls.push(target.pathname);
      if (target.pathname === '/api/me/recent-played') {
        assert.equal(options.credentials, 'same-origin');
        assert.equal(options.method, 'GET');
        return reply({ tracks: [recentTrack(10, '歌手'), recentTrack(11, '不可播', false)] });
      }
      return reply({}, 502);
    });
    const feed = await client.load();
    assert.equal(calls.filter((route) => route === '/api/me/recent-played').length, 1);
    assert.deepEqual(feed.latest, []);
    assert.deepEqual(feed.genres, []);
    assert.deepEqual(
      feed.forYou.map(({ key }) => key),
      ['local:10'],
    );
  });

  it('取消请求会拒绝加载，并不会退化为空推荐或继续补封面', async () => {
    const { createDiscoverClient } = await import('../frontend/src/services/music/discover.ts');
    const controller = new AbortController();
    const reason = new DOMException('退出发现页', 'AbortError');
    const requests = [];
    const client = createDiscoverClient(
      async (url, { signal }) => {
        requests.push(url);
        assert.equal(signal, controller.signal);
        if (openUrl(url).pathname === '/api/netease/style/songs') controller.abort(reason);
        return reply({});
      },
      async () => [],
    );
    await assert.rejects(client.load(controller.signal), (error) => error === reason);
    assert.equal(
      requests.some((url) => url.includes('/song/detail')),
      false,
    );

    const count = requests.length;
    await assert.rejects(client.load(controller.signal), (error) => error === reason);
    assert.equal(requests.length, count);
  });
});
