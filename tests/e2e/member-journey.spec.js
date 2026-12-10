const { test, expect } = require('./business-test');
const { generateSync } = require('otplib');
const { ADMIN, MEMBER, wave, readApplicationLink: readLink } = require('./fixtures');
const { startIsolatedServer } = require('./isolated-server');
const { openUpload } = require('./workspace-fixture');

const origin = 'http://127.0.0.1:4328';
const readApplicationLink = (email, purpose) => readLink(email, purpose, 4328);
test.use({ baseURL: origin });
let stopServer;
test.beforeAll(async () => {
  stopServer = await startIsolatedServer(4328);
});
test.afterAll(async () => {
  await stopServer?.();
});
async function post(client, url, data) {
  const csrf = await client.get('/api/security/csrf-token');
  expect(csrf.ok()).toBeTruthy();
  return client.post(url, {
    headers: { Origin: origin, 'X-CSRF-Token': (await csrf.json()).csrfToken },
    data,
  });
}
async function loginUi(page) {
  await page.goto('/');
  await page.getByRole('button', { name: /点击进入/ }).click();
  await page.getByLabel(/邮箱地址/).fill(MEMBER.email);
  await page.locator('#password').fill(MEMBER.password);
  await page.getByRole('button', { name: '验证身份', exact: true }).click();
}
async function revealPlayer(page) {
  await page.mouse.move(700, 998);
  await expect(page.locator('[data-global-player]')).toHaveClass(/is-visible/);
}
async function expectRestoredTrack(page, title) {
  await expect(page.locator('[data-player-track] strong')).toHaveText(title);
  expect(
    await page.evaluate(() => {
      const [audio] = window.__acceptanceAudios;
      return {
        paused: audio.paused,
        time: audio.currentTime,
        hasSource: audio.hasAttribute('src'),
      };
    }),
  ).toEqual({ paused: true, time: 0, hasSource: false });
}
test('申请审批 → 密码登录 → 绑定及验证 2FA → 混合队列真实音频播放与恢复', async ({
  page,
  browser,
}, info) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // 不替换媒体播放实现，只计数真实 Audio；网易云 CDN 内容替换为可解码的合成 WAV。
  await page.addInitScript(() => {
    const Original = window.Audio;
    window.__acceptanceAudios = [];
    window.Audio = function (...args) {
      const audio = new Original(...args);
      window.__acceptanceAudios.push(audio);
      return audio;
    };
    window.Audio.prototype = Original.prototype;
  });
  await page.context().route('https://*.music.126.net/**', (route) =>
    route.request().url().endsWith('.wav')
      ? route.fulfill({ contentType: 'audio/wav', body: wave() })
      : route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#987654"/></svg>',
        }),
  );
  // CI 无独立 GPU：原场景使用低画质按需绘图，验证首帧/选择而非连续动画性能。

  const client = page.request;
  const adminContext = await browser.newContext({ baseURL: origin });
  try {
    await test.step('申请后直接审批和激活走真实隔离 API，不再等待邮箱验证', async () => {
      expect(
        (
          await client.post('/api/applications', {
            data: { email: MEMBER.email, nickname: '验收成员' },
          })
        ).status(),
      ).toBe(403);
      const submitted = await post(client, '/api/applications', {
        email: MEMBER.email,
        nickname: '验收成员',
      });
      expect(submitted.status()).toBe(202);
      // 简化流程不再生成验证邀请或验证邮件。
      expect(readApplicationLink(MEMBER.email, 'verify')).toBe('');
      expect(
        (await post(client, '/api/applications/verify-email', { token: 'a'.repeat(43) })).status(),
      ).toBe(410);
      expect((await post(client, '/api/auth/login', MEMBER)).status()).toBe(401);
      expect((await post(client, '/api/admin/applications/1/approve', {})).status()).toBe(401);
      const admin = adminContext.request;
      expect((await post(admin, '/api/auth/login', ADMIN)).status()).toBe(200);
      const setup = await post(admin, '/api/auth/2fa/setup', { password: ADMIN.password });
      const secret = (await setup.json()).secret;
      expect(
        (await post(admin, '/api/auth/2fa/confirm', { code: generateSync({ secret }) })).status(),
      ).toBe(200);
      const pending = (await (await admin.get('/api/admin/applications?status=pending')).json())
        .applications;
      const application = pending.find((item) => item.nickname === '验收成员');
      expect(application.canReview).toBe(true);
      expect(
        (await post(admin, `/api/admin/applications/${application.id}/approve`, {})).status(),
      ).toBe(200);
      await expect.poll(() => readApplicationLink(MEMBER.email, 'activate')).not.toBe('');
      const activationToken = new URL(readApplicationLink(MEMBER.email, 'activate')).hash.slice(
        '#token='.length,
      );
      expect(
        (
          await post(client, '/api/auth/activate', {
            token: activationToken,
            password: MEMBER.password,
          })
        ).status(),
      ).toBe(200);
    });
    let secret, confirmationStep, confirmationCode, recoveryCode;
    await test.step('浏览器登录、设置中绑定认证器，密码错误不能绑定', async () => {
      await loginUi(page);
      await expect(page.locator('[data-album-archive]')).toBeVisible();
      await expect(page.locator('[data-album-archive]')).toHaveAttribute(
        'data-entry-phase',
        'ready',
      );
      await page.locator('[data-nav="settings"]').click();
      await page.getByRole('button', { name: '账号与安全', exact: true }).click();
      await page.getByRole('button', { name: '管理 2FA' }).click();
      await page.getByLabel('当前密码').fill('wrong-password');
      await page.getByRole('button', { name: /开始绑定/ }).click();
      await expect(page.locator('[data-factor-status]')).toContainText('验证失败');
      await page.getByLabel('当前密码').fill(MEMBER.password);
      await page.getByRole('button', { name: /开始绑定/ }).click();
      const secretElement = page.locator('.two-factor-secret');
      await expect(secretElement).not.toBeEmpty();
      secret = await secretElement.textContent();
      const confirmationEpoch = Date.now() / 1000;
      confirmationStep = Math.floor(confirmationEpoch / 30);
      confirmationCode = generateSync({ secret, epoch: confirmationEpoch });
      await page.getByLabel('认证器验证码').fill(confirmationCode);
      await page.getByRole('button', { name: /确认启用/ }).click();
      await expect(page.locator('.two-factor-codes')).toBeVisible();
      recoveryCode = (await page.locator('.two-factor-codes').textContent()).split('\n')[0];
      await page.getByRole('button', { name: '我已保存恢复码' }).click();
      await page.getByRole('button', { name: '关闭设置', exact: true }).click();
      expect((await post(client, '/api/auth/logout', {})).status()).toBe(200);
    });
    await test.step('密码正确仍不能访问音乐，2FA 错码与重放被拒绝', async () => {
      await loginUi(page);
      const dialog = page.locator('[data-login-factor-dialog]');
      await expect(dialog).toBeVisible();
      expect((await client.get('/api/local/music')).status()).toBe(401);
      expect((await client.get('/api/footprint/timeline')).status()).toBe(401);
      expect((await client.get('/api/me/last-played')).status()).toBe(401);
      expect((await client.get('/api/auth/me')).ok()).toBeTruthy();
      expect((await (await client.get('/api/auth/me')).json()).authenticated).toBe(false);
      await dialog
        .getByLabel('验证码', { exact: true })
        .fill(generateSync({ secret }) === '000000' ? '999999' : '000000');
      await expect(dialog.locator('[data-factor-feedback]')).toContainText('验证失败');
      expect(
        (await post(client, '/api/auth/2fa/verify', { code: confirmationCode })).status(),
      ).toBe(401);
      // 等待下一真实 TOTP 时间窗，而不是关闭服务端重放检查或写入认证状态。
      await expect
        .poll(() => Math.floor(Date.now() / 30000), { timeout: 35000, intervals: [250] })
        .toBeGreaterThan(confirmationStep);

      await dialog.getByLabel('验证码', { exact: true }).fill(generateSync({ secret }));
      await expect(page.locator('[data-album-archive]')).toBeVisible();
      expect((await client.get('/api/local/music')).status()).toBe(200);
      expect((await client.get('/api/admin/applications')).status()).toBe(403);
    });
    let localId;
    await test.step('真实上传、Range 与两种来源加入同一个队列', async () => {
      await openUpload(page);
      await page.locator('[data-upload-file]').setInputFiles({
        name: 'acceptance.wav',
        mimeType: 'audio/wav',
        buffer: wave(),
      });
      await page.locator('[data-upload-title]').fill('验收本地歌曲');
      await page.locator('[data-upload-artist]').fill('验收歌手');
      await page.locator('[data-upload-album]').fill('验收专辑');
      const uploadResponse = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/local/music' &&
          response.request().method() === 'POST',
      );
      await page.locator('[data-upload-submit]').click();
      const uploaded = await uploadResponse;
      expect(uploaded.status()).toBe(201);
      localId = (await uploaded.json()).track.sourceId;
      await expect(page.locator('[data-upload-feedback]')).toContainText('上传成功');
      await page.locator('[data-upload-back]').click();
      await expect(
        page.locator('[data-user-content]').getByText('验收本地歌曲', { exact: true }),
      ).toBeVisible();
      const range = await client.get(`/api/local/music/${localId}/stream`, {
        headers: { Range: 'bytes=0-43' },
      });
      expect(range.status()).toBe(206);
      expect((await range.body()).length).toBe(44);
      await page.locator('[data-nav="search"]').click();
      await page.getByRole('searchbox', { name: '搜索音乐' }).fill('验收');
      await page.getByRole('searchbox', { name: '搜索音乐' }).press('Enter');
      await expect(page.locator('[data-song-search-panel] [data-queue-play]')).toHaveCount(2);
      await page.locator(`[data-song-search-panel] [data-queue-play="local:${localId}"]`).click();
      await page.locator('[data-song-search-panel] [data-queue-play="netease:900001"]').click();
      await expect
        .poll(async () => (await (await client.get('/api/me/queue')).json()).tracks?.length)
        .toBe(2);
    });
    await test.step('同一个真实 Audio 依次播放本地与模拟 CDN 音频，歌词同步', async () => {
      await page.locator(`[data-song-search-panel] [data-queue-play="local:${localId}"]`).click();
      await expect
        .poll(() => page.evaluate(() => window.__acceptanceAudios[0]?.currentTime || 0))
        .toBeGreaterThan(0.1);
      expect(await page.evaluate(() => window.__acceptanceAudios.length)).toBe(1);
      expect(await page.evaluate(() => window.__acceptanceAudios[0].currentSrc)).toContain(
        `/api/local/music/${localId}/stream`,
      );
      await revealPlayer(page);
      await page.getByRole('button', { name: '下一首', exact: true }).click();
      await expect
        .poll(() => page.evaluate(() => window.__acceptanceAudios[0].currentSrc))
        .toContain('e2e.music.126.net/audio.wav');
      await expect
        .poll(() => page.evaluate(() => window.__acceptanceAudios[0].currentTime))
        .toBeGreaterThan(1.1);
      await revealPlayer(page);
      await page.getByRole('button', { name: '展开播放器与歌词', exact: true }).click();
      await expect(page.locator('[data-expanded-title]')).toHaveText('验收云端歌曲');
      await expect(page.locator('[data-player-lyrics] .is-current')).toContainText('第二句');

      expect(await page.evaluate(() => window.__acceptanceAudios.length)).toBe(1);
    });
    let footprintNote, memoryCardId;
    await test.step('真实播放自动记录混合来源，足迹随笔、回忆卡片与广场走真实 API', async () => {
      await page.locator('[data-player-close]').click();
      await page.locator('[data-nav="footprint"]').click();
      const footprint = page.locator('[data-footprint-page]');
      await expect(footprint).toBeVisible();
      await expect
        .poll(async () => (await (await client.get('/api/footprint/timeline')).json()).total)
        .toBeGreaterThanOrEqual(2);
      const timeline = await (await client.get('/api/footprint/timeline')).json();
      expect(new Set(timeline.events.map((item) => item.source))).toEqual(
        new Set(['local', 'netease']),
      );
      const localEvent = timeline.events.find((item) => item.source === 'local');
      const cloudEvent = timeline.events.find((item) => item.source === 'netease');
      footprintNote = '真实接口验收：声音留下了足迹';
      await footprint.locator(`[data-fp-note-edit="${localEvent.id}"]`).click();
      await footprint.getByRole('textbox', { name: '听歌随笔' }).fill(footprintNote);
      await footprint.getByRole('button', { name: '保存随笔', exact: true }).click();
      await expect(footprint.locator('.fp-note')).toContainText(footprintNote);
      await footprint.locator('[data-fp-tab="studio"]').click();
      await expect(footprint.locator('[data-fp-feedback]')).toHaveAttribute('data-error', 'false');
      await footprint.locator(`[data-fp-pick="${localEvent.id}"]`).check();
      await footprint.locator(`[data-fp-pick="${cloudEvent.id}"]`).check();
      await footprint.locator('[data-fp-generate]').click();
      await footprint.locator('[data-fp-title]').fill('隔离验收回忆卡片');
      await expect(footprint.locator('.fp-card-preview')).toContainText('隔离验收回忆卡片');
      await footprint.locator('[data-fp-save-card]').click();
      const savedPreview = footprint.locator('[data-fp-card-dialog]');
      await expect(savedPreview.locator('.fp-saved-card-art')).toBeVisible();
      await expect(savedPreview.locator('[data-fp-share]')).toBeEnabled();
      memoryCardId = (await (await client.get('/api/footprint/cards')).json()).cards[0].id;
      await savedPreview.locator('[data-fp-share]').click();
      const dialog = footprint.locator('[data-fp-dialog]');
      await dialog.getByRole('textbox').fill('只在明确分享后出现在广场');
      await dialog.getByRole('button', { name: '确认分享', exact: true }).click();
      await expect(dialog).toBeHidden();
      await page.keyboard.press('Escape');
      await expect(savedPreview).toBeHidden();
      await footprint.locator('[data-fp-tab="square"]').click();
      await footprint.locator('[data-fp-open-post]').first().click();
      await expect(footprint.locator('.fp-detail-caption')).toHaveText('只在明确分享后出现在广场');
      await footprint.locator('[data-fp-like]').click();
      await expect(footprint.locator('[data-fp-like]')).toHaveAttribute('aria-pressed', 'true');
      await footprint.getByRole('textbox', { name: '评论内容' }).fill('评论同样保存到隔离数据库');
      await footprint.getByRole('button', { name: '发送', exact: true }).click();
      await expect(footprint.locator('.fp-comment-list')).toContainText('评论同样保存到隔离数据库');
      const download = page.waitForEvent('download');
      await footprint.locator('[data-fp-download]').click();
      const exported = await download;
      expect(exported.suggestedFilename()).toBe('隔离验收回忆卡片.png');
      // 同时验证实际文件签名，避免只修改扩展名而未导出 PNG。
      const bytes = require('node:fs').readFileSync(await exported.path());
      expect(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(
        true,
      );

      await page.locator('[data-nav="settings"]').click();
      await page.locator('[data-theme-preference="dark"]').click();
      await page.getByRole('button', { name: '关闭设置', exact: true }).click();

      await page.locator('[data-nav="settings"]').click();
      await page.locator('[data-theme-preference="light"]').click();
      await page.getByRole('button', { name: '关闭设置', exact: true }).click();
      expect(await page.evaluate(() => window.__acceptanceAudios.length)).toBe(1);
    });
    await test.step('刷新回到最近播放的曲目，保持暂停且点击播放从头开始', async () => {
      await expect
        .poll(async () => (await (await client.get('/api/me/last-played')).json()).track?.title)
        .toBe('验收云端歌曲');
      const before = (await (await client.get('/api/footprint/timeline')).json()).total;
      await page.reload();
      await expectRestoredTrack(page, '验收云端歌曲');
      expect((await (await client.get('/api/footprint/timeline')).json()).total).toBe(before);
      await revealPlayer(page);
      await page
        .locator('[data-global-player]')
        .getByRole('button', { name: '播放', exact: true })
        .click();
      await expect
        .poll(() => page.evaluate(() => window.__acceptanceAudios[0].currentTime))
        .toBeGreaterThan(0);
      expect(await page.evaluate(() => window.__acceptanceAudios[0].currentSrc)).toContain(
        'e2e.music.126.net/audio.wav',
      );
    });
    await test.step('重新登录仍从数据库恢复混合队列和私人足迹', async () => {
      await page.locator('[data-nav="settings"]').click();
      await page.getByRole('button', { name: '账号与安全', exact: true }).click();
      await page.locator('[data-settings-logout]').click();
      await expect(page).toHaveURL(/\/login/);
      // 用一次性恢复码完成重新登录，避免再等待一个 TOTP 时间窗。
      expect((await post(client, '/api/auth/login', MEMBER)).status()).toBe(200);
      expect((await client.get('/api/me/queue')).status()).toBe(401);
      expect((await post(client, '/api/auth/2fa/recovery', { code: recoveryCode })).status()).toBe(
        200,
      );
      await page.goto('/');
      await page.getByRole('button', { name: /点击进入/ }).click();
      await expect(page.locator('[data-album-archive]')).toBeVisible();
      await expectRestoredTrack(page, '验收云端歌曲');
      await page.locator('[data-nav="footprint"]').click();
      await expect(page.locator('.fp-note')).toContainText(footprintNote);
      await page.locator('[data-fp-tab="studio"]').click();
      await page.getByRole('button', { name: '查看回忆卡片', exact: true }).click();
      await expect(page.locator(`[data-fp-open-card="${memoryCardId}"]`)).toContainText(
        '隔离验收回忆卡片',
      );
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.locator('[data-fp-tab="timeline"]')).toBeVisible();
      await page.locator('[data-fp-tab="timeline"]').click();

      await page.setViewportSize({ width: 1440, height: 1000 });
      await revealPlayer(page);
      await page.locator('[data-player-queue-toggle]').click();
      const queue = page.locator('[data-queue-items]');
      await expect(queue.locator('[data-queue-key]')).toHaveCount(2);
      await expect(queue).toContainText('验收本地歌曲');
      await expect(queue).toContainText('验收云端歌曲');

      expect((await post(client, '/api/auth/logout', {})).status()).toBe(200);
      await post(client, '/api/auth/login', MEMBER);
      expect((await post(client, '/api/auth/2fa/recovery', { code: recoveryCode })).status()).toBe(
        401,
      );
    });
    expect(errors).toEqual([]);
    await info.attach('acceptance-environment.json', {
      contentType: 'application/json',
      body: JSON.stringify(
        {
          browserVersion: browser.version(),
          viewport: page.viewportSize(),
          deviceScaleFactor: await page.evaluate(() => devicePixelRatio),
          sceneAdapter: '测试侧无渲染场景替身；只验收页面业务，不验证真实画面与入场动画',
          audio: '真实 HTMLAudioElement；本地受保护流与模拟网易云 CDN',
          database: '独立临时 SQLite；不连接真实账号数据库',
        },
        null,
        2,
      ),
    });
  } finally {
    await adminContext.close();
  }
});
