const { test, expect } = require('./business-test');
const { setup } = require('./audio-lab-fixture');
const fs = require('node:fs');

test('音频实验室共用播放器，生成真实声纹、切换视图、导出并归还焦点', async ({ page }) => {
  const errors = await setup(page);
  const trigger = page.locator('[data-global-player] [data-audio-lab-open]');
  await trigger.click();
  const lab = page.getByRole('dialog', { name: '音频实验室' });
  await expect(lab.locator('[data-lab-status]')).toHaveText('实时采样');
  await lab.getByRole('button', { name: '暂停播放' }).click();
  await expect(lab.locator('[data-lab-status]')).toHaveText('已暂停');
  await lab.getByRole('button', { name: '继续播放' }).click();
  await lab.getByRole('button', { name: '生成声纹档案' }).click();
  await expect(lab.getByRole('button', { name: '导出 PNG' })).toBeVisible();
  await expect(lab.getByText('分段 BPM')).toBeVisible();
  for (const name of ['Mel 频谱', 'MFCC', '对数频谱']) {
    const button = lab.getByRole('button', { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  }
  const download = page.waitForEvent('download');
  await lab.getByRole('button', { name: '导出 PNG' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/声纹档案.*\.png/);
  const bytes = fs.readFileSync(await file.path());
  expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  expect(bytes.readUInt32BE(16)).toBe(1440);
  await lab.getByRole('button', { name: '返回实时' }).click();
  await page.keyboard.press('Escape');
  await expect(lab).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => window.__migrationAudios.map((audio) => audio.paused))).toEqual([
    false,
  ]);
  expect(errors).toEqual([]);
});

test('窄屏从展开播放器进入，取消请求、读取失败和重试均保留播放', async ({ page }) => {
  const errors = await setup(page);
  await page.setViewportSize({ width: 375, height: 780 });
  await page.mouse.move(180, 775);
  await page.locator('[data-player-open-compact]').click();
  await page.locator('[data-player-expanded] [data-audio-lab-open]').click();
  const lab = page.locator('[data-audio-lab]');
  const generate = lab.getByRole('button', { name: '生成声纹档案' });
  let requests = 0;
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/api/local/music/1/stream', async (r) => {
    if (r.request().resourceType() !== 'fetch') return r.fallback();
    requests++;
    if (requests === 1) await hold;
    if (requests === 2) return r.fulfill({ status: 403, body: 'private /etc/test' });
    return r.fallback();
  });
  await generate.click();
  await expect.poll(() => requests).toBe(1);
  await lab.getByRole('button', { name: '取消分析' }).click();
  release();
  await generate.click();
  await expect(lab.getByRole('alert')).toContainText('无法读取完整音频');
  await expect(lab).not.toContainText('private');
  await generate.click();
  await expect(lab.getByRole('button', { name: '导出 PNG' })).toBeVisible();
  await lab.getByRole('button', { name: '关闭音频实验室' }).click();
  await expect(lab).toHaveCount(0);
  await expect(page.locator('[data-player-close]')).toBeVisible();
  expect(await page.evaluate(() => window.__migrationAudios.map((audio) => audio.paused))).toEqual([
    false,
  ]);
  expect(errors).toEqual([]);
});

test('自动切歌时取消上一首的分析，迟到的错误不影响新档案', async ({ page }) => {
  const errors = await setup(
    page,
    [1, 3].map((id) => ({
      source: 'local',
      sourceId: String(id),
      trackKey: 'local:' + id,
      title: '迁移曲目 ' + id,
      artists: [{ name: '隔离测试歌手' }],
      album: { name: '隔离专辑' },
      durationMs: 60000,
      coverUrl: null,
      playable: true,
    })),
  );
  await page.locator('[data-global-player] [data-audio-lab-open]').click();
  const lab = page.locator('[data-audio-lab]');
  const generate = lab.getByRole('button', { name: '生成声纹档案' });
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/api/local/music/1/stream', async (route) => {
    if (route.request().resourceType() !== 'fetch') return route.fallback();
    await hold;
    await route.fulfill({ status: 403 });
  });
  const pending = page.waitForRequest(
    (r) => r.resourceType() === 'fetch' && r.url().endsWith('/api/local/music/1/stream'),
  );
  try {
    await generate.click();
    const first = await pending;
    await page.evaluate(() => window.__migrationAudios[0].dispatchEvent(new Event('ended')));
    await expect(lab).toContainText('迁移曲目 3');
    await expect.poll(() => first.failure()?.errorText).toContain('ABORTED');
  } finally {
    release();
  }
  await expect(lab.locator('[data-lab-status]')).toHaveText('实时采样');
  await generate.click();
  await expect(lab.getByRole('button', { name: '导出 PNG' })).toBeVisible();
  await expect(lab).toContainText('迁移曲目 3');
  await expect(lab.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('音乐换装取消旧歌曲分析，使用新歌生成预览且不打断播放', async ({ page }) => {
  const errors = await setup(
    page,
    [1, 3].map((id) => ({
      source: 'local',
      sourceId: String(id),
      trackKey: 'local:' + id,
      title: '迁移曲目 ' + id,
      artists: [{ name: '隔离测试歌手' }],
      album: { name: '隔离专辑' },
      durationMs: 60000,
      coverUrl: null,
      playable: true,
    })),
  );
  await page.locator('[data-user-tab="avatar"]').click();
  await page.locator('[data-avatar-tab="auto"]').click();
  await page.locator('[data-lock="top"]').click();
  const button = page.getByRole('button', { name: '用当前歌曲生成穿搭' });
  const studio = page.locator('[data-avatar-studio]');
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/api/local/music/1/stream', async (route) => {
    if (route.request().resourceType() !== 'fetch') return route.fallback();
    await hold;
    await route.fulfill({ status: 403 });
  });
  const pending = page.waitForRequest(
    (r) => r.resourceType() === 'fetch' && r.url().endsWith('/api/local/music/1/stream'),
  );
  try {
    await button.click();
    const first = await pending;
    await page.evaluate(() => window.__migrationAudios[0].dispatchEvent(new Event('ended')));
    await expect.poll(() => first.failure()?.errorText).toContain('ABORTED');
  } finally {
    release();
  }
  await expect(studio.locator('.recent-row')).toHaveCount(0);
  await button.click();
  await expect(studio.locator('[role="status"].auto-caption')).toContainText('迁移曲目 3');
  await expect(studio.locator('.recent-row')).toHaveCount(1);
  await expect(studio.locator('[role="alert"]')).toHaveCount(0);
  await studio.locator('[data-avatar-tab="music"]').click();
  await expect(studio.getByRole('status')).toContainText('迁移曲目 3');
  await expect(studio.locator('.music-features .music-bar')).toHaveCount(8);
  await expect(studio.locator('.music-ranking .music-bar')).toHaveCount(4);
  await expect(studio.locator('.music-reasons dt')).toHaveCount(6);
  await expect(studio.locator('.music-reasons')).toContainText('已锁定');
  await expect(studio.locator('.music-reasons')).toContainText('已保留原配色');
  await page.setViewportSize({ width: 375, height: 800 });
  await button.click();
  await expect(studio.locator('.music-features')).toContainText('BPM');
  expect(
    await studio.locator('.music-avatar').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await studio.locator('[data-avatar-tab="auto"]').click();
  await expect(studio.locator('.recent-row')).toHaveCount(2);
  await studio.locator('[data-preset="stage"]').click();
  await studio.locator('[data-avatar-tab="music"]').click();
  await expect(studio.locator('.music-bar')).toHaveCount(0);
  expect(await page.evaluate(() => window.__migrationAudios.map((audio) => audio.paused))).toEqual([
    false,
  ]);
  expect(errors).toEqual([]);
});

test('音乐小人调节即刻更新，跨页保留预览，恢复不重复读取歌曲', async ({ page }) => {
  const errors = await setup(page);
  await page.locator('[data-user-tab="avatar"]').click();
  const studio = page.locator('[data-avatar-studio]');
  const open = (tab) => studio.locator('[data-avatar-tab="' + tab + '"]').click();
  await open('music');
  await studio.getByRole('button', { name: '用当前歌曲生成穿搭' }).click();
  const sliders = studio.getByRole('slider');
  await expect(sliders).toHaveCount(8);
  const reset = studio.getByRole('button', { name: '恢复歌曲原始特征' });
  await expect(reset).toBeDisabled();
  const snapshot = async () => ({
    values: await sliders.evaluateAll((nodes) => nodes.map((node) => node.value)),
    ranking: await studio.locator('.music-ranking').textContent(),
    reasons: await studio.locator('.music-reasons').textContent(),
    image: await studio.getByRole('img', { name: '音乐小人预览', exact: true }).innerHTML(),
  });
  const original = await snapshot();
  let streams = 0;
  page.on('request', (request) => {
    if (request.url().includes('/stream') && request.resourceType() === 'fetch') streams++;
  });
  const energy = studio.getByRole('slider', { name: '能量' });
  await energy.press('Home');
  const quiet = await snapshot();
  await energy.press('End');
  await expect(energy).toHaveValue('1');
  const loud = await snapshot();
  expect(loud.ranking).not.toBe(quiet.ranking);
  expect(loud.image === quiet.image).toBe(false);
  expect(loud.reasons).not.toBe(quiet.reasons);
  await studio.getByRole('slider', { name: '调式' }).press('End');
  await studio.getByRole('slider', { name: '节奏速度' }).press('Home');
  await expect(studio.locator('.music-features')).toContainText('60 BPM');
  await expect(studio.locator('.music-features')).toContainText('大调');
  await open('auto');
  await expect(studio.locator('.recent-row')).toHaveCount(1);
  await expect(studio.locator('.auto-caption')).toContainText('手动调节');
  await open('music');
  await reset.click();
  await expect(reset).toBeDisabled();
  expect(await snapshot()).toEqual(original);
  expect(streams).toBe(0);
  expect(errors).toEqual([]);
});
