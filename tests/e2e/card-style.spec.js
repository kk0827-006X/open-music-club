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
  const recordsTab = page.getByRole('button', { name: '选择听歌记录', exact: true });
  const cardsTab = page.getByRole('button', { name: '查看回忆卡片', exact: true });
  const recordsPage = page.locator('#fp-studio-records');
  const cardsPage = page.locator('#fp-studio-cards');
  await expect(recordsTab).toHaveAttribute('aria-pressed', 'true');
  await expect(recordsTab).toHaveCSS('border-bottom-width', '2px');
  await expect(recordsTab).toHaveCSS('border-top-width', '0px');
  await expect(recordsTab).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(cardsPage).toBeHidden();
  const recordList = recordsPage.locator('.fp-picker-list');
  const firstRecord = recordList.locator('li').first();
  await expect(recordsPage.locator('.fp-picker')).toHaveCSS('border-top-width', '0px');
  await expect(recordList).toHaveCSS('border-top-style', 'solid');
  await expect(firstRecord).toHaveCSS('border-bottom-style', 'solid');
  await expect(firstRecord.locator('label')).toHaveCSS('min-height', '66px');
  const pickToday = page.getByRole('button', { name: '全选今日已听', exact: true });
  const generate = page.getByRole('button', { name: '生成回忆卡片', exact: true });
  for (const property of ['border-top-style', 'border-top-left-radius', 'padding-inline-start']) {
    const value = await generate.evaluate(
      (button, name) => getComputedStyle(button).getPropertyValue(name),
      property,
    );
    await expect(pickToday).toHaveCSS(property, value);
  }
  await pickToday.click();
  await expect(page.locator('[data-fp-pick]:checked')).toHaveCount(53);
  await cardsTab.click();
  await expect(cardsTab).toHaveAttribute('aria-pressed', 'true');
  await expect(cardsPage).toBeVisible();
  await expect(recordsPage).toBeHidden();
  await expect(cardsPage).toHaveCSS('border-top-width', '0px');
  await expect(cardsPage).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(cardsPage).toContainText('还没有生成过卡片');
  await recordsTab.click();
  await expect(recordsPage.locator('[data-fp-pick]:checked')).toHaveCount(53);
  await page.getByRole('button', { name: '取消今日全选', exact: true }).click();
  await expect(page.locator('[data-fp-pick]:checked')).toHaveCount(0);
  await pickToday.click();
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
  const previewCard = editor.locator('.fp-card-preview svg');
  const editorPanel = editor.locator('.fp-studio-side');
  const desktopCard = await previewCard.boundingBox();
  const desktopPanel = await editorPanel.boundingBox();
  expect(desktopPanel.x).toBeGreaterThan(desktopCard.x + desktopCard.width);
  expect(desktopPanel.y).toBeCloseTo(desktopCard.y, 0);
  await expect(editorPanel.getByRole('button', { name: '保存回忆卡片' })).toBeVisible();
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
  await page.setViewportSize({ width: 390, height: 844 });
  const narrowCard = await previewCard.boundingBox();
  const narrowPanel = await editorPanel.boundingBox();
  expect(narrowCard.y).toBeGreaterThan(narrowPanel.y + narrowPanel.height);
  expect(narrowCard.x).toBeGreaterThanOrEqual(narrowPanel.x);
  expect(narrowCard.x + narrowCard.width).toBeLessThanOrEqual(narrowPanel.x + narrowPanel.width);
  await page.getByRole('radio', { name: '月光蓝调' }).click();
  await expect(previewCard).toHaveAttribute('data-card-palette', 'sky');
  await page.locator('[data-fp-save-card]').click();
  const savedArtwork = editor.locator('.fp-saved-card-art svg');
  await expect(savedArtwork).toHaveAttribute('data-card-palette', 'sky');
  await expect(editor.locator('input, fieldset')).toHaveCount(0);
  const actions = editor.getByRole('group', { name: '卡片操作' });
  await expect(actions.getByRole('button')).toHaveCount(3);
  await expect(actions.locator('button > svg')).toHaveCount(3);
  await expect(actions).toHaveText('');
  const imageBox = await savedArtwork.boundingBox();
  const deleteBox = await actions.getByRole('button', { name: '删除卡片' }).boundingBox();
  expect(deleteBox.y).toBeGreaterThanOrEqual(imageBox.y + imageBox.height);
  expect(deleteBox.x + deleteBox.width).toBeCloseTo(imageBox.x + imageBox.width, 0);
  await expect(editor).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(editor).toHaveCSS('padding-top', '0px');
  await expect(editor).toHaveCSS('border-top-width', '0px');

  const stored = await (await client.get('/api/footprint/cards')).json();
  const id = stored.cards[0].id;
  expect(stored.cards[0].data.trackCount).toBe(53);
  expect(stored.cards[0].data.style).toBe('sky');
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(cardsPage).toBeVisible();
  await expect(recordsPage).toBeHidden();
  const shelfCard = page.locator(`[data-fp-open-card="${id}"]`);
  await expect(shelfCard).toBeFocused();
  await expect(shelfCard).toHaveAccessibleName('反光回忆卡片');
  await expect(shelfCard.locator(':scope > span')).toHaveCount(1);
  expect((await shelfCard.boundingBox()).height).toBeCloseTo(
    (await shelfCard.locator('svg').boundingBox()).height,
    0,
  );
  const shelf = page.getByRole('group', { name: '回忆卡片画廊' });
  await expect(shelf.getByRole('button')).toHaveCount(1);
  await expect(shelfCard).toHaveCSS('border-top-width', '0px');
  await expect(shelfCard).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Enter');
  await expect(savedArtwork).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(actions.getByRole('button', { name: '下载卡片' })).toBeFocused();
  const download = page.waitForEvent('download');
  await actions.getByRole('button', { name: '下载卡片' }).click();
  expect((await download).suggestedFilename()).toBe('反光回忆卡片.svg');

  await actions.getByRole('button', { name: '分享到广场' }).click();
  const confirmation = page.locator('[data-fp-dialog]');
  await confirmation.getByRole('textbox').fill('风格持久化验收');
  await confirmation.getByRole('button', { name: '确认分享' }).click();
  await expect(confirmation).toBeHidden();
  await expect(actions.getByRole('button', { name: '分享到广场' })).toHaveCount(0);
  await expect(savedArtwork).toBeVisible();
  const posts = await (await client.get('/api/footprint/posts/mine')).json();
  const postId = posts.posts[0].id;
  for (let index = 1; index <= 6; index++) {
    const seededCard = await write('/api/footprint/cards', {
      title: `轮播验收卡片 ${index}`,
      eventIds: stored.cards[0].eventIds.slice(0, 1),
    });
    expect(seededCard.ok()).toBeTruthy();
  }
  await page.reload();
  await page.locator('[data-fp-tab="studio"]').click();
  await cardsTab.click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const firstCard = shelf.getByRole('button', { name: '轮播验收卡片 6' });
  const secondCard = shelf.getByRole('button', { name: '轮播验收卡片 5' });
  const panels = shelf.locator('.ag-panel');
  const previous = shelf.getByRole('button', { name: '上一张卡片' });
  const next = shelf.getByRole('button', { name: '下一张卡片' });
  await expect(firstCard).toHaveAttribute('aria-current', 'true');
  await expect(panels).toHaveCount(3);
  const narrowArtwork = await firstCard.locator('svg').boundingBox();
  expect(narrowArtwork.width / narrowArtwork.height).toBeCloseTo(480 / 730, 2);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(panels).toHaveCount(5);
  const gallery = shelf.locator('.accordion-gallery');
  await expect(gallery).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(firstCard).toHaveCSS('transition-duration', '0.72s');
  await previous.scrollIntoViewIfNeeded();
  await page.mouse.move(4, 4);
  await firstCard.evaluate((button) => button.focus({ preventScroll: true }));
  await expect(firstCard).toHaveAttribute('aria-current', 'true');
  await previous.press('Enter');
  await expect(shelfCard).toHaveAttribute('aria-current', 'true');
  await expect
    .poll(() =>
      gallery.evaluate((track) =>
        track.getAnimations().some((animation) => animation.effect.getTiming().duration === 500),
      ),
    )
    .toBe(true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await next.press('Enter');
  await expect(firstCard).toHaveAttribute('aria-current', 'true');
  const collapsedArtwork = await secondCard.locator('svg').boundingBox();
  const collapsedFrame = await secondCard.locator('.ag-panel__frame').boundingBox();
  expect(collapsedArtwork.width).toBeGreaterThan(collapsedFrame.width);
  await secondCard.hover();
  await expect(secondCard).toHaveAttribute('aria-current', 'true');
  await expect
    .poll(
      async () => (await secondCard.boundingBox()).width - (await firstCard.boundingBox()).width,
    )
    .toBeGreaterThan(0);
  const frame = await secondCard.locator('.ag-panel__frame').boundingBox();
  const artwork = await secondCard.locator('svg').boundingBox();
  expect(artwork.width / artwork.height).toBeCloseTo(480 / 730, 2);
  expect(artwork.width).toBeCloseTo(collapsedArtwork.width, 0);
  expect(artwork.height).toBeCloseTo(collapsedArtwork.height, 0);
  expect(artwork.x).toBeCloseTo(frame.x, 0);
  expect(artwork.y).toBeCloseTo(frame.y, 0);
  expect(artwork.width).toBeCloseTo(frame.width, 0);
  expect(artwork.height).toBeCloseTo(frame.height, 0);
  await expect(secondCard).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.mouse.move(4, 4);
  await firstCard.focus();
  await firstCard.scrollIntoViewIfNeeded();
  await expect(firstCard).toHaveAttribute('aria-current', 'true');
  await expect
    .poll(
      async () => (await firstCard.boundingBox()).width - (await secondCard.boundingBox()).width,
    )
    .toBeGreaterThan(40);
  const dragStart = await firstCard.boundingBox();
  const dragX = dragStart.x + dragStart.width / 2;
  const dragY = dragStart.y + Math.min(80, dragStart.height / 2);
  await page.mouse.move(dragX, dragY);
  await page.mouse.down();
  await page.mouse.move(dragX - 110, dragY, { steps: 8 });
  await page.mouse.up();
  await expect(secondCard).toHaveAttribute('aria-current', 'true');
  await expect(editor).toBeHidden();
  await secondCard.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(firstCard).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(shelfCard).toBeFocused();
  await expectTracksAboveTitle(shelfCard.locator('svg'));
  await shelfCard.click();
  await expect(savedArtwork).toHaveAttribute('data-card-palette', 'sky');
  await expectTracksAboveTitle(savedArtwork);
  expect((await (await client.get(`/api/footprint/posts/${postId}`)).json()).card.data.style).toBe(
    'sky',
  );
  await page.mouse.click(4, 4);
  await expect(editor).toBeHidden();
  await expect(shelfCard).toBeFocused();
  await page.locator('[data-fp-tab="square"]').click();
  const post = page.locator(`[data-fp-open-post="${postId}"]`);
  await expect(post.locator('.fp-reflective-surface')).toBeVisible();
  await expectTracksAboveTitle(post.locator('svg'));
  await post.click();
  await expect(page.locator('.fp-detail-card .fp-reflective-surface')).toBeVisible();
  await expectTracksAboveTitle(page.locator('.fp-detail-card svg'));

  await page.locator('[data-fp-tab="studio"]').click();
  await cardsTab.click();
  await previous.click();
  await shelfCard.click();
  await actions.getByRole('button', { name: '删除卡片' }).click();
  await confirmation.getByRole('button', { name: '取消', exact: true }).click();
  await expect(confirmation).toBeHidden();
  await expect(savedArtwork).toBeVisible();
  await actions.getByRole('button', { name: '删除卡片' }).click();
  await confirmation.getByRole('button', { name: '确认删除' }).click();
  await expect(shelfCard).toHaveCount(0);
  expect(errors).toEqual([]);
});
