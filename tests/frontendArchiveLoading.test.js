const { it } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { withReactHarness } = require('./helpers/reactHarness');

it('档案下载校验真实 GLB、找不到资源、HTML 回退、版本不符及截断', async () => {
  const { readArchiveModel } = await import('../frontend/src/graphics/archive/model-download.ts');
  const bytes = readFileSync('frontend/public/assets/archive-cassette.glb');
  const data = await readArchiveModel(new Response(bytes));
  assert.deepEqual(Buffer.from(data), bytes);
  const wrong = Buffer.from(bytes);
  wrong.writeUInt32LE(1, 4);
  for (const [response, reason] of [
    [new Response('', { status: 404 }), 'missing'],
    [new Response('', { status: 502 }), 'network'],
    [new Response('<!doctype html><title>站点入口</title>'), 'invalid'],
    [new Response(bytes.subarray(0, 4)), 'invalid'],
    [new Response(bytes.subarray(0, -1)), 'invalid'],
    [new Response(wrong), 'invalid'],
  ])
    await assert.rejects(readArchiveModel(response), { reason });
});

it('窄屏首次使用流畅档，手动选择优先，禁止本地存储时仍按屏宽降级', async () => {
  await withReactHarness(async ({ window }) => {
    const { readLowArchiveQuality, saveLowArchiveQuality } =
      await import('../frontend/src/features/settings/archive-quality.ts');
    window.innerWidth = 390;
    assert.equal(readLowArchiveQuality(), true);
    saveLowArchiveQuality(false);
    assert.equal(readLowArchiveQuality(), false);
    window.innerWidth = 1200;
    saveLowArchiveQuality(true);
    assert.equal(readLowArchiveQuality(), true);
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error();
      },
    });
    assert.equal(readLowArchiveQuality(), false);
    window.innerWidth = 390;
    assert.equal(readLowArchiveQuality(), true);
  });
});

it('二维列表可打开个人专辑，保留本地来源、播放、入队、返回和重试', async () => {
  await withReactHarness(async (h) => {
    const { LibraryView } = await import('../frontend/src/features/music-library/LibraryView.tsx');
    const song = { source: 'local', key: 'local:7', sourceId: '7', title: '本地测试' };
    const personal = {
      id: 'playlist:4',
      title: '独立歌单',
      personal: 'playlist',
      artist: '测试',
      totalTracks: 1,
      tracks: [],
    };
    const calls = [];
    await h.render(
      h.React.createElement(
        'main',
        { 'data-album-archive': true },
        h.React.createElement(LibraryView, {
          scene: { entryPhase: 'failed', setMode() {}, select() {}, wake() {} },
          fallback: 'invalid',
          active: true,
          actions: {
            play: async (track) => calls.push(['播放', track]),
            enqueue: (track) => calls.push(['队列', track]),
          },
          personalAlbums: [personal],
          loadPersonalTracks: async () => ({
            ...personal,
            tracks: [{ id: song.key, title: song.title, duration: '2:16', playable: true, song }],
          }),
          onSelected() {},
          onModeChanged() {},
          onRetry: () => calls.push('重试'),
        }),
      ),
    );
    assert.match(h.require('.archive-list').textContent, /独立歌单/);
    await h.click('.archive-list li:last-child button');
    assert.equal(
      h.require('[data-album-detail]').style.getPropertyValue('--detail-visibility'),
      '1',
    );
    await h.click('[data-album-play]');
    await h.click('[data-album-queue]');
    await h.click('[data-back-to-archive]');
    assert.equal(h.require('[data-album-detail]').hidden, true);
    assert.equal(h.require('.archive-list').hidden, false);
    await h.click('.archive-list header button');
    assert.deepEqual(calls, [['播放', song], ['队列', song], '重试']);
  });
});

it('公开模型版本匹配实际文件，等长损坏数据不能命中缓存', async () => {
  const { matchesVersion } = await import('../frontend/src/graphics/archive/model-cache.ts');
  const bytes = new Uint8Array(readFileSync('frontend/public/assets/archive-cassette.glb'));
  assert.equal(await matchesVersion(bytes.buffer), true);
  bytes[1000] ^= 1;
  assert.equal(await matchesVersion(bytes.buffer), false);
});

it('慢速持续接收仍受 90 秒总上限保护，不再发起重试', async (t) => {
  const { takeArchiveModel } = await import('../frontend/src/graphics/archive/model-download.ts');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await withReactHarness(async ({ window }) => {
    let calls = 0;
    window.fetch = async (_, { signal }) => {
      calls++;
      return new Response(
        new ReadableStream({
          start(controller) {
            const write = () => {
              if (signal.aborted) return;
              controller.enqueue(new Uint8Array(100));
              setTimeout(write, 10000);
            };
            signal.addEventListener('abort', () => controller.error(signal.reason));
            write();
          },
        }),
      );
    };
    const result = takeArchiveModel(new AbortController().signal, true);
    const check = assert.rejects(result, { reason: 'downloadTimeout' });
    for (let i = 0; i < 9; i++) {
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(10000);
    }
    await check;
    assert.equal(calls, 1);
  });
});
