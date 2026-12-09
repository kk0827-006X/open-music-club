const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const { pathToFileURL } = require('node:url');
const { withReactHarness } = require('./helpers/reactHarness');

const frontend = (name) => path.resolve(__dirname, '../frontend/src', name);
const load = (name) => import(pathToFileURL(frontend(name)).href);

const STAMP = { id: 'first_post', name: '初次投递', english: 'FIRST POST', glyph: '✦' };
const STATIONERY = { id: 'plain', name: '素笺', className: 'stationery-plain' };

function letter(overrides = {}) {
  return {
    id: 7,
    direction: 'in',
    status: 'delivered',
    note: '今晚想把这支曲子寄给你。',
    track: {
      key: 'local:3',
      source: 'local',
      sourceId: '3',
      title: '夜航',
      artist: '测试歌手',
      coverUrl: '/api/local/music/3/cover',
      playable: true,
      reason: null,
      playback: { kind: 'local-stream', url: '/api/local/music/3/stream' },
    },
    stationery: STATIONERY,
    stamp: STAMP,
    sender: { id: 2, nickname: '寄件人', anonymous: false },
    recipient: { id: 1, nickname: '收件人' },
    deliverAt: 1_760_000_000_000,
    createdAt: 1_759_999_000_000,
    readAt: null,
    deletedAt: null,
    parentId: null,
    rootId: 7,
    threadLength: 1,
    postmarks: [{ id: 'night', name: '深夜邮戳', english: 'MIDNIGHT', glyph: '☾' }],
    published: { senderOk: false, recipientOk: false, onWall: false },
    permissions: {
      edit: false,
      withdraw: false,
      reschedule: false,
      delete: true,
      restore: false,
      read: true,
      reply: true,
      publishSender: false,
      publishRecipient: true,
    },
    removedByAdmin: false,
    attachments: [],
    ...overrides,
  };
}

function collection(overrides = {}) {
  return {
    stamps: [
      { ...STAMP, rule: { type: 'send_count', n: 1 }, acquired: true, acquiredAt: 1, letterId: 7 },
      {
        id: 'ten_posts',
        name: '十封邮袋',
        english: 'TEN LETTERS',
        glyph: '✉',
        rule: { type: 'send_count', n: 10 },
        acquired: false,
        acquiredAt: null,
        letterId: null,
      },
    ],
    stationery: [
      {
        ...STATIONERY,
        english: 'PLAIN PAPER',
        rule: { type: 'always' },
        unlocked: true,
        acquiredAt: 1,
      },
      {
        id: 'dusk',
        name: '暮色',
        english: 'DUSK',
        className: 'stationery-dusk',
        rule: { type: 'receive_count', n: 1 },
        unlocked: false,
        acquiredAt: null,
      },
    ],
    postmarks: [{ id: 'night', name: '深夜邮戳', english: 'MIDNIGHT', glyph: '☾' }],
    stats: { sent: 1, received: 2, replies: 0, distinctPenPals: 2, maxThreadLength: 1 },
    ...overrides,
  };
}

describe('乐笺邮局前端', () => {
  it('写操作先取 CSRF，再以同源 Cookie 提交 JSON', async () => {
    const { createPostOfficeClient } = await load('services/post-office.ts');
    const calls = [];
    const client = createPostOfficeClient(async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () =>
          url.endsWith('csrf-token') ? { csrfToken: 'token' } : { letter: letter() },
      };
    });
    await client.createLetter({ recipientId: 2, trackKey: 'local:3', note: '短笺' });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, '/api/post/letters');
    assert.equal(calls[1].init.method, 'POST');
    assert.equal(calls[1].init.credentials, 'same-origin');
    assert.equal(calls[1].init.headers['X-CSRF-Token'], 'token');
    assert.equal(calls[1].init.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(calls[1].init.body), {
      recipientId: 2,
      trackKey: 'local:3',
      note: '短笺',
    });
  });

  it('错误状态映射为用户可读文案，不泄漏服务端内部路径', async () => {
    const { createPostOfficeClient } = await load('services/post-office.ts');
    const client = createPostOfficeClient(async () => ({
      ok: false,
      status: 404,
      json: async () => ({ success: false, message: '/srv/secret/database.sqlite' }),
    }));
    await assert.rejects(client.letter(99), (error) => {
      assert.equal(error.status, 404);
      assert.doesNotMatch(error.message, /secret|database/);
      return true;
    });
  });

  it('标准曲目转回播放器歌曲，封面只接受站内或网易云地址', async () => {
    const { letterToSong } = await load('services/post-office.ts');
    const song = letterToSong(letter());
    assert.equal(song.key, 'local:3');
    assert.equal(song.source, 'local');
    assert.equal(song.description, '');
    assert.equal(song.coverUrl, '/api/local/music/3/cover');
    const unsafe = letterToSong(
      letter({ track: { ...letter().track, coverUrl: 'javascript:alert(1)' } }),
    );
    assert.equal(unsafe.coverUrl, '/images/album-placeholder-01.svg');
    assert.equal(letterToSong(letter({ track: null })), null);
  });

  it('表单校验覆盖收信人、歌曲、300 字与 60 秒/一年投递窗口', async () => {
    const { validateCompose } = await load('services/post-office.ts');
    const now = Date.now();
    const base = {
      recipientId: 2,
      trackKey: 'local:3',
      note: '',
      mode: 'send',
      scheduled: false,
      deliverAt: null,
      isSelf: false,
    };
    assert.match(validateCompose({ ...base, recipientId: null }, now), /收信人/);
    assert.equal(validateCompose({ ...base, recipientId: null, parentId: 7 }, now), null);
    assert.match(validateCompose({ ...base, trackKey: null }, now), /歌曲/);
    assert.match(validateCompose({ ...base, note: '音'.repeat(301) }, now), /300/);
    assert.match(
      validateCompose({ ...base, scheduled: true, deliverAt: now + 30_000 }, now),
      /60 秒/,
    );
    assert.match(
      validateCompose(
        { ...base, scheduled: true, deliverAt: now + 366 * 24 * 60 * 60 * 1000 },
        now,
      ),
      /一年/,
    );
    assert.match(validateCompose({ ...base, isSelf: true }, now), /时光信/);
    assert.equal(validateCompose({ ...base, mode: 'draft' }, now), null);
    assert.equal(validateCompose({ ...base, scheduled: true, deliverAt: now + 90_000 }, now), null);
  });

  it('时间与状态文案可读，投递倒计时按天/小时/分钟降级', async () => {
    const { deliveryCountdown, formatDateTime, statusText, scheduleBounds } =
      await load('services/post-office.ts');
    assert.equal(statusText('scheduled'), '在途');
    assert.equal(statusText('hidden'), '已移除');
    assert.match(formatDateTime(1_760_000_000_000), /^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}$/);
    const now = 1_760_000_000_000;
    assert.match(deliveryCountdown(now + 30 * 60_000, now), /30 分钟/);
    assert.match(deliveryCountdown(now + 3 * 3_600_000, now), /3 小时/);
    assert.match(deliveryCountdown(now + 2 * 86_400_000, now), /2 天/);
    assert.equal(deliveryCountdown(now - 1, now), '已送达');
    const bounds = scheduleBounds(now);
    assert.match(bounds.min, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    assert.match(bounds.max, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });

  it('邮局样式只使用主题变量、不覆盖全站字体或隐藏顶部品牌，且旧原生目录已移除', () => {
    const css = fs.readFileSync(frontend('styles/post-office.css'), 'utf8');
    assert.match(
      fs.readFileSync(frontend('style.css'), 'utf8'),
      /@import '\.\/styles\/post-office\.css'/,
    );
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
    assert.doesNotMatch(css, /--post-serif|font-family/);
    assert.doesNotMatch(css, /\.album-archive\[data-view='post'\]\s*\.archive-nav\s*\{/);
    assert.doesNotMatch(
      css,
      /\.album-archive\[data-view='post'\]\s*\.archive-brand\s*\{[^}]*opacity:\s*0/,
    );
    assert.match(css, /\.stationery-plain/);
    assert.match(css, /\.post-office-page/);
    assert.match(css, /prefers-reduced-motion/);
    assert.equal(fs.existsSync(frontend('post-office')), false);
  });

  it('信件卡片自动转义用户输入，航线图支持两城连线与缺城提示', async () => {
    await withReactHarness(async (h) => {
      const { LetterCard } = await load('features/post-office/LetterParts.tsx');
      const { RouteMap } = await load('features/post-office/RouteMap.tsx');
      await h.render(
        h.React.createElement(
          'ul',
          null,
          h.React.createElement(LetterCard, {
            letter: letter({
              note: '<script>alert(1)</script>',
              sender: { id: null, nickname: '<img src=x onerror=1>', anonymous: true },
            }),
            selected: false,
            onOpen: () => {},
          }),
        ),
      );
      assert.equal(h.query('script'), null);
      assert.equal(h.query('img[src="x"]'), null);
      assert.match(h.require('[data-letter-open="7"]').textContent, /匿名来信/);

      const route = {
        penPal: { id: 2, nickname: '收件人' },
        me: { city: { id: 'beijing', name: '北京', country: '中国', lat: 39.9, lon: 116.4 } },
        penPalCity: { id: 'shanghai', name: '上海', country: '中国', lat: 31.23, lon: 121.47 },
        missingCity: { me: false, penPal: false },
        stats: { letters: 2, distanceKm: 2134, cities: 2, countries: 1, firstAt: 1, lastAt: 2 },
        letters: [
          {
            id: 8,
            direction: 'out',
            note: '第二封',
            trackTitle: '夜航',
            trackArtist: '测试歌手',
            deliverAt: 2,
            distanceKm: 1067,
          },
          {
            id: 7,
            direction: 'in',
            note: '第一封',
            trackTitle: null,
            trackArtist: null,
            deliverAt: 1,
            distanceKm: 1067,
          },
        ],
      };
      await h.render(h.React.createElement(RouteMap, { route }));
      h.require('svg.post-route-map');
      assert.equal(h.document.querySelectorAll('.post-route-arc').length, 2);
      assert.match(h.require('svg.post-route-map').textContent, /北京/);
      assert.match(h.require('svg.post-route-map').textContent, /上海/);

      await h.render(
        h.React.createElement(RouteMap, {
          route: { ...route, me: { city: null }, missingCity: { me: true, penPal: false } },
        }),
      );
      assert.match(h.require('.post-route-empty').textContent, /笔友档案/);
    });
  });

  it('编辑旧草稿保留原信纸、邮票、匿名与预约设置，过期预约不会即时投递', async () => {
    const updates = [];
    await withReactHarness(
      async (h) => {
        const { ComposeView } = await load('features/post-office/ComposeView.tsx');
        const renderDraft = (deliverAt) =>
          h.render(
            h.React.createElement(ComposeView, {
              key: deliverAt,
              client: {
                updateLetter: async (id, changes) => {
                  updates.push({ id, changes });
                  return letter({ id, status: 'scheduled' });
                },
              },
              members: [{ id: 2, nickname: '收件人', blocked: false }],
              selfId: 1,
              senderName: '当前账号',
              initial: {
                draftId: 7,
                recipientId: 2,
                trackKey: 'local:3',
                note: '更新正文',
                deliverAt,
              },
              onCancel: () => {},
              onSent: () => {},
            }),
          );
        const future = Date.now() + 3_600_000;
        await renderDraft(future);
        await h.click('[data-compose-draft]');
        await renderDraft(future + 1);
        await h.click('[data-compose-send]');
        assert.equal(updates.length, 2);
        for (const { id, changes } of updates) {
          assert.equal(id, 7);
          for (const field of ['stationeryId', 'stampId', 'anonymous', 'deliverAt']) {
            assert.equal(Object.hasOwn(changes, field), false);
          }
        }
        assert.equal(updates[1].changes.send, true);
        await renderDraft(Date.now() - 60_000);
        await h.click('[data-compose-send]');
        assert.equal(updates.length, 2);
        assert.match(h.require('.post-compose-feedback').textContent, /定时投递至少需要/);
      },
      { fetch: async () => ({ ok: true, json: async () => ({ success: true, tracks: [] }) }) },
    );
  });

  it('原生 React 邮局页复用统一侧栏、合并信箱、精简写信页并按需聚合设置', async () => {
    const calls = [];
    const cleanedAttachments = [];
    let submits = 0;
    let played = 0;
    let finishUpload;
    let finishPenPals;
    let penPalSignal;
    let cityAttempts = 0;
    let finishMore;
    let moreSignal;
    let currentSettings = { notifyInApp: true, cityId: null };
    const onlineLetter = letter({
      id: 17,
      track: {
        ...letter().track,
        key: 'netease:12',
        source: 'netease',
        sourceId: '12',
        coverUrl: null,
      },
    });
    const coverCalls = [];
    const readLetter = letter({
      status: 'read',
      readAt: 1_760_000_100_000,
      permissions: { ...letter().permissions, read: false },
    });
    const outboxLetter = letter({
      id: 9,
      direction: 'out',
      status: 'delivered',
      note: '寄出去的一首歌。',
      permissions: { ...letter().permissions, read: false, reply: false },
    });

    const client = {
      overview: async () => ({
        userId: 1,
        unread: 1,
        notifyInApp: currentSettings.notifyInApp,
        outbox: { delivered: 1 },
        quota: {
          limits: { dailySendLimit: 20, dailyRecipientLimit: 5, inFlightLimit: 50 },
          sentToday: 0,
          inFlight: 0,
          remainingToday: 20,
        },
        collection: { stamps: 1, stationery: 1, totalStamps: 8, totalStationery: 6 },
      }),
      inbox: async ({ cursor } = {}, signal) => {
        calls.push('inbox');
        if (cursor) {
          moreSignal = signal;
          return new Promise((resolve) => {
            finishMore = resolve;
          });
        }
        return { letters: [letter()], nextCursor: 'old-page', unread: 1 };
      },
      outbox: async () => {
        calls.push('outbox');
        return { letters: [outboxLetter], nextCursor: null, counts: { delivered: 1 } };
      },
      letter: async () => letter(),
      markRead: async () => {
        calls.push('markRead');
        return { letter: readLetter, stampsGained: ['first_post'] };
      },
      collection: async () => {
        calls.push('collection');
        return collection();
      },
      members: async () => [{ id: 2, nickname: '好友小王', blocked: false }],
      uploadAttachments: () =>
        new Promise((resolve) => {
          finishUpload = resolve;
        }),
      removeAttachment: async (id) => {
        cleanedAttachments.push(id);
        return { deleted: true };
      },
      createLetter: async () => {
        submits += 1;
        return outboxLetter;
      },
      thread: async () => ({ rootId: 7, letters: [letter()], length: 1 }),
      updateLetter: async () => letter(),
      deleteLetter: async () => ({ deleted: true }),
      wall: async () => ({
        letters: [letter(), onlineLetter, { ...onlineLetter, id: 18 }],
        nextCursor: null,
      }),
      penPals: (signal) => {
        penPalSignal = signal;
        return new Promise((resolve) => {
          finishPenPals = resolve;
        });
      },
      trash: async () => ({ letters: [], retentionDays: 30 }),
      restoreTrash: async () => ({ restored: true }),
      purgeTrash: async () => ({ deleted: true }),
      settings: async () => currentSettings,
      saveSettings: async (next) => {
        currentSettings = { ...currentSettings, ...next };
        return currentSettings;
      },
      blocks: async () => [],
      block: async () => ({ blocked: true, userId: 2 }),
      unblock: async () => ({ blocked: false, userId: 2 }),
      cities: async () => {
        cityAttempts += 1;
        if (cityAttempts < 3) throw new Error('暂时无法读取城市');
        return [{ id: 'beijing', name: '北京', country: '中国', lat: 39.9, lon: 116.4 }];
      },
      penPalRoute: async () => ({
        penPal: { id: 2, nickname: '好友小王' },
        me: { city: null },
        penPalCity: null,
        missingCity: { me: true, penPal: true },
        stats: { letters: 1, distanceKm: 0, cities: 0, countries: 0, firstAt: 1, lastAt: 1 },
        letters: [],
      }),
      search: async () => ({ letters: [], nextCursor: null }),
    };

    const fetchStub = async (url) => {
      if (url.startsWith('/api/netease/song/detail?')) {
        coverCalls.push(url);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            code: 200,
            songs: [{ id: 12, al: { picUrl: 'https://p1.music.126.net/post-cover.jpg' } }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () =>
          url === '/api/local/music'
            ? {
                success: true,
                tracks: [
                  {
                    id: 3,
                    sourceId: '3',
                    title: '夜航',
                    artists: [{ name: '测试歌手' }],
                    album: { name: '专辑' },
                    durationMs: 1000,
                    coverUrl: null,
                    uploadedBy: { nickname: '好友小王' },
                  },
                ],
              }
            : { csrfToken: 'token' },
      };
    };

    await withReactHarness(
      async (h) => {
        const { default: PostOfficePage } = await load('features/post-office/PostOfficePage.tsx');
        await h.render(
          h.React.createElement(PostOfficePage, {
            active: true,
            client,
            personalLibrary: { profile: async () => ({ nickname: '当前测试者' }) },
            play: async () => {
              played += 1;
            },
            enqueue: () => {},
          }),
        );

        // 统一布局：可拖动分隔线 + LineSidebar 4 项标签 + 唯一右上角写信入口
        h.require('.sidebar-layout--post');
        h.require('button.sidebar-divider[role="separator"]');
        assert.deepEqual(
          [...h.document.querySelectorAll('[data-post-tab]')].map((el) => el.dataset.postTab),
          ['inbox', 'gallery', 'penpals', 'trash'],
        );
        assert.match(h.require('.post-eyebrow').textContent, /乐笺邮局/);
        assert.equal(h.document.querySelectorAll('[data-post-new]').length, 1);

        // 读信与播放
        await h.click('[data-letter-open="7"]');
        assert.ok(calls.includes('markRead'));
        assert.match(h.require('[data-post-detail-panel]').textContent, /今晚想把这支曲子寄给你/);
        await h.click('[data-detail-play="7"]');
        assert.equal(played, 1);

        // 翻页未完成时切换信箱，旧分页结果不得追加到寄件箱。
        await h.click('[data-post-more]');
        await h.click('[data-mailbox-box="out"]');
        assert.ok(calls.includes('outbox'));
        finishMore({ letters: [letter({ id: 71 })], nextCursor: 'stale', unread: 1 });
        await h.flush();
        assert.equal(moreSignal?.aborted, true);
        assert.match(h.require('[data-post-list]').textContent, /寄出去的一首歌/);
        assert.equal(h.query('[data-letter-open="71"]'), null);
        assert.equal(h.query('[data-post-more]'), null);
        await h.click('[data-mailbox-box="in"]');

        // 打开信箱偏好弹窗：复用原生 Modal 与 SquishSwitch
        await h.click('[data-post-prefs-open]');
        const prefsModal = h.require('[data-post-prefs-modal]');
        assert.equal(prefsModal.open, true);
        await h.click('[data-post-prefs-modal] [role="switch"]');
        assert.equal(currentSettings.notifyInApp, false);
        assert.equal(h.query('[data-post-unread]'), null);
        await h.click('[data-post-prefs-close]');

        // 明信片只在展开后展示正文，播放独立操作。
        await h.click('[data-post-tab="gallery"]');
        assert.equal(calls.includes('collection'), false);
        assert.match(h.require('[data-post-content]').textContent, /明信片墙/);
        await h.flush();
        assert.deepEqual(coverCalls, ['/api/netease/song/detail?ids=12']);
        assert.deepEqual(
          [...h.document.querySelectorAll('.post-wall-card [data-post-card-open] img')].map(
            (image) => image.getAttribute('src'),
          ),
          [
            '/api/local/music/3/cover',
            'https://p1.music.126.net/post-cover.jpg',
            'https://p1.music.126.net/post-cover.jpg',
          ],
        );
        assert.doesNotMatch(h.require('[data-post-content]').textContent, /邮票、信纸与邮戳/);
        const postcard = h.require('[data-post-card-open="7"]');
        assert.match(postcard.textContent, /寄件人 → 收件人/);
        assert.match(postcard.textContent, /NO.0007/);
        assert.doesNotMatch(h.require('[data-post-content]').textContent, /今晚想把这支曲子寄给你/);
        await h.click('[data-post-play="7"]');
        assert.equal(played, 2);
        assert.equal(h.require('[data-post-wall-dialog]').open, false);
        await h.click('[data-post-card-open="7"]');
        const wallDialog = h.require('[data-post-wall-dialog]');
        assert.equal(wallDialog.open, true);
        assert.match(wallDialog.textContent, /今晚想把这支曲子寄给你/);
        assert.equal(wallDialog.querySelector('[data-modal-close]'), null);
        assert.ok(wallDialog.querySelector('button[aria-label="播放 夜航"] [data-ui-icon="play"]'));
        await h.React.act(async () => {
          wallDialog.dispatchEvent(new h.window.Event('cancel', { cancelable: true }));
        });
        assert.equal(wallDialog.open, false);
        assert.equal(h.document.querySelectorAll('[data-post-new]').length, 1);

        // 快速切换笔友档案 -> 回收站：旧请求被中止，不会覆盖新视图
        await h.click('[data-post-tab="penpals"]');
        await h.click('[data-post-tab="trash"]');
        assert.equal(penPalSignal?.aborted, true);
        finishPenPals([]);
        await h.flush();
        assert.match(h.require('[data-post-content]').textContent, /回收站/);

        // 切回笔友档案检查内嵌城市选择
        await h.click('[data-post-tab="penpals"]');
        finishPenPals([]);
        await h.flush();
        assert.equal(h.query('[data-post-city] option[value="beijing"]'), null);
        await h.click('[data-post-tab="trash"]');
        await h.click('[data-post-tab="penpals"]');
        finishPenPals([]);
        await h.flush();
        assert.equal(cityAttempts, 3);
        h.require('[data-post-city] option[value="beijing"]');

        // 极简写信页：只保留收/寄件人、随信歌曲、内容、附件，无信纸/邮票/匿名/定时
        await h.click('[data-post-new]');
        h.require('[data-post-compose]');
        assert.equal(h.require('[data-compose-sender]').textContent, '当前测试者');
        assert.equal(h.query('input[name="post-stationery"]'), null);
        assert.equal(h.query('input[name="post-stamp"]'), null);
        assert.equal(h.query('[data-compose-anonymous]'), null);
        assert.equal(h.query('[data-compose-schedule]'), null);
        assert.equal(h.query('[data-compose-publish]'), null);

        // 附件上传中禁用提交，离开写信页后清理未绑定附件
        const files = h.require('[data-compose-files]');
        Object.defineProperty(files, 'files', {
          value: [new h.window.File(['image'], 'picture.png', { type: 'image/png' })],
          configurable: true,
        });
        await h.React.act(async () => {
          files.dispatchEvent(new h.window.Event('change', { bubbles: true }));
        });
        await h.flush();
        assert.equal(h.require('[data-compose-send]').disabled, true);
        assert.equal(h.require('[data-compose-draft]').disabled, true);
        await h.click('[data-post-tab="inbox"]');
        finishUpload([
          {
            id: 51,
            size: 5,
            name: 'picture.png',
            kind: 'image',
            mime: 'image/png',
            url: '/api/post/attachments/51',
          },
        ]);
        await h.flush();
        assert.deepEqual(cleanedAttachments, [51]);
        assert.equal(submits, 0);
      },
      { fetch: fetchStub },
    );
  });
});
