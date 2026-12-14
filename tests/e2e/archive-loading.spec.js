const { test, expect } = require('./business-test');
const { mockWorkspace } = require('./workspace-fixture');
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const model = '**/assets/archive-cassette.glb';
const root = '[data-album-archive]';

test('欢迎动画时已请求模型，错误网页转入列表，重试复用会话并恢复三维', async ({ page }, info) => {
  let count = 0;
  await page.route(model, async (route) => {
    count++;
    if (count === 1) {
      await route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>错误的资源</title>',
      });
    } else await route.continue();
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const started = page.waitForRequest(model);
  const entering = mockWorkspace(page);
  await started;
  await expect(page.locator('[data-authorized-stage]')).toBeVisible();
  await page.locator('.sequence-enter').click();
  await entering;
  const list = page.locator('.archive-list');
  await expect(list).toBeVisible();
  await expect(list).toContainText('模型文件不完整或格式有误');
  await expect(page.locator('[data-nav="settings"]')).toBeInViewport();
  await page.screenshot({ path: info.outputPath('mobile-list.png') });
  expect(count).toBe(1);
  await list.locator('li button').first().tap();
  await expect(page.locator('[data-album-play]').first()).toBeEnabled();
  await page.locator('[data-album-queue]').first().tap();
  await page.locator('[data-back-to-archive]').tap();
  await page.getByRole('button', { name: '重试三维' }).tap();
  await page.getByRole('button', { name: '跳过动画' }).tap();
  await expect(page.locator(root)).toHaveAttribute('data-entry-phase', 'ready');
  expect(count).toBe(2);
  expect(await page.evaluate(() => window.__migrationAudios.length)).toBe(1);
  await page.locator('[data-nav="settings"]').tap();
  await expect(page.getByRole('switch', { name: '降低三维档案墙画质' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
});

test('慢网显示下载阶段，手动切到列表后迟到模型不会覆盖页面', async ({ page }, info) => {
  let finish;
  const held = new Promise((resolve) => {
    finish = resolve;
  });
  await page.route(model, async (route) => {
    await held;
    await route.continue();
  });
  try {
    await mockWorkspace(page);
    await expect(page.locator('[data-load-stage="download"]')).toBeVisible();
    await page.screenshot({ path: info.outputPath('mobile-progress.png') });
    await page.getByRole('button', { name: '直接使用二维列表' }).tap();
    await expect(page.locator('.archive-list')).toBeVisible();
  } finally {
    finish();
  }
  await page.locator('[data-nav="user"]').tap();
  await page.locator('[data-nav="library"]').tap();
  await expect(page.locator('.archive-list')).toBeVisible();
  expect(await page.evaluate(() => window.__businessScenes?.length ?? 0)).toBe(0);
});

test('模型下载卡住会自动降级，不阻断音乐库与导航', async ({ page }) => {
  await page.clock.install();
  let requests = 0;
  let finish;
  const held = new Promise((resolve) => {
    finish = resolve;
  });
  await page.route(model, async (route) => {
    requests++;
    await held;
    await route.continue();
  });
  try {
    await mockWorkspace(page);
    await expect.poll(() => requests).toBe(1);
    await page.clock.fastForward(15001);
    await expect.poll(() => requests).toBe(2);
    await expect(page.locator('[data-load-stage="download"]')).toBeVisible();
    await page.clock.fastForward(15001);
    await expect(page.locator('.archive-list')).toContainText('专辑模型下载超时', {
      timeout: 21000,
    });
    expect(requests).toBe(2);
    await expect(page.locator('[data-archive-navigation]')).not.toHaveAttribute('inert', '');
    await expect(page.locator('.archive-player-layer')).not.toHaveAttribute('inert', '');
  } finally {
    finish();
  }
});

test('连续分段下载超过 25 秒仍可入场，重新进入复用本地模型', async ({ page }) => {
  await page.clock.install();
  let requests = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/archive-cassette.glb')) requests++;
  });
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      const response = await original(url, init);
      if (!String(url).endsWith('/archive-cassette.glb')) return response;
      const bytes = new Uint8Array(await response.arrayBuffer());
      return new Response(
        new ReadableStream({
          start(controller) {
            let offset = 0;
            window.nextPart = () => {
              const next = offset + bytes.length / 4;
              controller.enqueue(bytes.slice(offset, next));
              offset = next;
              if (offset === bytes.length) controller.close();
            };
            window.nextPart();
          },
        }),
      );
    };
  });
  await mockWorkspace(page);
  for (const percent of [25, 50, 75]) {
    await expect(page.locator('[data-load-stage="download"]')).toContainText(percent + '%');
    await page.clock.fastForward(10000);
    await page.evaluate(() => window.nextPart());
  }
  await expect(page.locator(root)).toHaveAttribute('data-entry-phase', 'ready');
  expect(requests).toBe(1);
  await page.reload();
  await expect(page.locator(root)).toHaveAttribute('data-entry-phase', 'ready');
  expect(requests).toBe(1);
});

test('存储不可用且首个请求断网时自动重试成功', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new Error('禁止存储');
      },
    }),
  );
  let count = 0;
  await page.route(model, (route) => (++count === 1 ? route.abort('failed') : route.continue()));
  await mockWorkspace(page);
  await expect(page.locator(root)).toHaveAttribute('data-entry-phase', 'ready');
  expect(count).toBe(2);
});
