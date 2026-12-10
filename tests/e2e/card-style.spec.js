const { test, expect } = require('./business-test');
const { useIsolatedBusinessServer } = require('./isolated-server');
useIsolatedBusinessServer(test, 4332);
const { PASSWORD } = require('./fixtures');
test.use({ deviceScaleFactor: 1 });

async function expectTracksAboveTitle(svg) {
  await expect(svg).toBeVisible();
  const [track, title, height] = await svg.evaluate((node) => {
    const texts = [...node.querySelectorAll('text')];
    return [
      Number(texts.find((text) => text.textContent === '配色验收歌曲').getAttribute('y')),
      Number(texts.find((text) => text.textContent === '反光回忆卡片').getAttribute('y')),
      node.viewBox.baseVal.height,
    ];
  });
  expect(track / height).toBeLessThan(0.45);
  expect(title / height).toBeGreaterThan(0.65);
}

// 使用真实隔离 SQLite/API/Session，仅替换图形负载与外部封面。
test('回忆卡片预览、配色与各处反光效果', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const client = page.context().request;
  async function write(url, data) {
    const csrf = await client.get('/api/security/csrf-token');
    return client.post(url, {
      headers: { Origin: 'http://127.0.0.1:4332', 'X-CSRF-Token': (await csrf.json()).csrfToken },
      data,
    });
  }
  expect((await write('/api/auth/login', PASSWORD)).ok()).toBeTruthy();
  for (let sourceId = 123; sourceId < 176; sourceId++) {
    expect(
      (
        await write('/api/footprint/events', {
          source: 'local',
          sourceId: String(sourceId),
          title: '配色验收歌曲',
          artist: '隔离歌手',
          durationMs: 60000,
        })
      ).ok(),
    ).toBeTruthy();
  }
  await page.route('https://*.music.126.net/**', (route) => route.abort());

  await page.goto('/footprint');
  await page.locator('[data-fp-tab="studio"]').click();
  await page.locator('[data-fp-pick-today]').click();
  await expect(page.locator('[data-fp-pick]:checked')).toHaveCount(53);
  await page.locator('[data-fp-generate]').click();
  const editor = page.locator('[data-fp-card-dialog]');
  await expect(editor).toBeVisible();
  expect((await (await client.get('/api/footprint/cards')).json()).total).toBe(0);
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(page.locator('[data-fp-generate]')).toBeFocused();
  await page.locator('[data-fp-generate]').click();
  await editor.locator('[data-fp-title]').fill('反光回忆卡片');
  await page.getByRole('radio', { name: '玫瑰奶昔' }).check();
  await expect(page.locator('.fp-card-preview svg')).toHaveAttribute('data-card-palette', 'rose');
  await expectTracksAboveTitle(editor.locator('.fp-card-preview svg'));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const draftSurface = editor.locator('.fp-reflective-surface');
  await draftSurface.hover({ position: { x: 100, y: 50 } });
  await expect(draftSurface).toHaveAttribute('style', /--rc-rotate-x/);
  await expect(draftSurface.locator('canvas')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(draftSurface).toHaveCSS('transform', 'none');
  await expect(draftSurface.locator('canvas')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('[data-fp-save-card]').click();
  await expect(editor.locator('[data-fp-download]')).toBeEnabled();
  const stored = await (await client.get('/api/footprint/cards')).json();
  const id = stored.cards[0].id;
  expect(stored.cards[0].data.trackCount).toBe(53);
  await page.getByRole('radio', { name: '薄荷气泡' }).click();
  await expect(page.locator('.fp-card-preview svg')).toHaveAttribute('data-card-palette', 'mint');
  const shared = await write('/api/footprint/posts', { cardId: id, caption: '风格持久化验收' });
  const postId = (await shared.json()).postId;
  await page.reload();
  await page.locator('[data-fp-tab="studio"]').click();
  await expect(page.locator('.fp-card-mini .fp-reflective-surface').first()).toBeVisible();
  await expectTracksAboveTitle(page.locator('.fp-card-mini svg').first());
  await page.locator(`[data-fp-open-card="${id}"]`).click();
  await expect(page.getByRole('radio', { name: '薄荷气泡' })).toBeChecked();
  await expect(page.locator('.fp-card-preview svg')).toHaveAttribute('data-card-palette', 'mint');
  expect((await (await client.get(`/api/footprint/posts/${postId}`)).json()).card.data.style).toBe(
    'mint',
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('radio', { name: '月光蓝调' }).click();
  await expect(page.locator('.fp-card-preview svg')).toHaveAttribute('data-card-palette', 'sky');
  await editor.getByRole('button', { name: '关闭回忆卡片' }).click();
  await page.locator('[data-fp-tab="square"]').click();
  const post = page.locator(`[data-fp-open-post="${postId}"]`);
  await expect(post.locator('.fp-reflective-surface')).toBeVisible();
  await expectTracksAboveTitle(post.locator('svg'));
  await post.click();
  await expect(page.locator('.fp-detail-card .fp-reflective-surface')).toBeVisible();
  await expectTracksAboveTitle(page.locator('.fp-detail-card svg'));

  expect(errors).toEqual([]);
});
