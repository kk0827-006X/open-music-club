const sharp = require('sharp');
const { test, expect } = require('./business-test');
const { mockWorkspace, showQueue } = require('./workspace-fixture');
const { AVATAR_OTHER, wave } = require('./fixtures');

test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: [
      '--enable-unsafe-swiftshader',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  },
});

test('展开播放器发送文字、图片和网页录音，撤回后媒体失效', async ({ page, baseURL }) => {
  const token = await page.request.get('/api/security/csrf-token');
  expect(token.ok()).toBe(true);
  const login = await page.request.post('/api/auth/login', {
    data: AVATAR_OTHER,
    headers: { Origin: baseURL, 'X-CSRF-Token': (await token.json()).csrfToken },
  });
  expect(login.status()).toBe(200);

  await mockWorkspace(page);
  await page.route('**/api/security/csrf-token', (route) => route.continue());
  await page.route('**/api/me/danmaku**', (route) => route.continue());
  await page.route('**/api/netease/song/url/v1?**', (route) =>
    route.fulfill({
      json: { code: 200, data: [{ id: 2, url: 'https://e2e.music.126.net/danmaku.wav' }] },
    }),
  );
  await page.route('https://e2e.music.126.net/danmaku.wav', (route) =>
    route.fulfill({ body: wave(), contentType: 'audio/wav' }),
  );

  await expect(page.locator('[data-album-archive]')).toHaveAttribute('data-entry-phase', 'ready');
  await showQueue(page);
  await page.locator('[data-player-queue-panel] [data-queue-play="netease:2"]').click();
  await expect.poll(() => page.evaluate(() => window.__migrationAudios[0].paused)).toBe(false);
  await page.mouse.move(700, 998);
  await page.locator('[data-player-open]').click();
  await page.locator('[data-expanded-toggle]').click();

  const panel = page.locator('[data-player-danmaku]');
  await panel.locator('[data-player-dm-toggle]').click();
  const submit = async () => {
    const posted = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/me/danmaku' &&
        response.request().method() === 'POST',
    );
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    const response = await posted;
    expect(response.status()).toBe(201);
    return (await response.json()).message;
  };

  await panel.locator('[data-player-dm-content]').fill('这一句属于隔离验收');
  const text = await submit();
  await expect(panel.locator(`[data-player-dm-message="${text.id}"]`)).toContainText(
    '这一句属于隔离验收',
  );

  await panel.locator('[data-player-dm-kind]').selectOption('image');
  const image = await sharp({
    create: { width: 8, height: 8, channels: 3, background: 'orange' },
  })
    .png()
    .toBuffer();
  await panel.locator('[data-player-dm-file]').setInputFiles({
    name: 'isolated.png',
    mimeType: 'image/png',
    buffer: image,
  });
  const textSentAt = Date.now();
  await expect.poll(() => Date.now() - textSentAt).toBeGreaterThan(2_100);
  const picture = await submit();
  const pictureRow = panel.locator(`[data-player-dm-message="${picture.id}"]`);
  await expect(pictureRow.getByRole('img', { name: '图片弹幕' })).toBeVisible();

  await panel.locator('[data-player-dm-kind]').selectOption('voice');
  const record = panel.locator('[data-player-dm-record]');
  await record.click();
  await expect(record).toHaveText('结束录音');
  const recordingSince = Date.now();
  await expect.poll(() => Date.now() - recordingSince).toBeGreaterThan(2_100);
  await record.click();
  await expect(panel.locator('[data-player-dm-selected]')).toContainText('.wav');
  const voice = await submit();
  expect(voice.mediaDurationMs).toBeGreaterThan(0);
  expect(voice.mediaDurationMs).toBeLessThanOrEqual(60_000);
  const media = await page.request.get(voice.mediaUrl);
  expect(media.status()).toBe(200);
  expect(media.headers()['content-type']).toContain('audio/wav');
  expect((await media.body()).subarray(0, 4).toString()).toBe('RIFF');
  expect(await page.evaluate(() => window.__migrationAudios.length)).toBe(1);

  await panel.locator(`[data-player-dm-delete="${voice.id}"]`).click();
  await expect(panel.locator(`[data-player-dm-message="${voice.id}"]`)).toHaveCount(0);
  expect((await page.request.get(voice.mediaUrl)).status()).toBe(404);
  await page.locator('[data-player-close]').click();
  await expect(panel).toHaveCount(0);
});
