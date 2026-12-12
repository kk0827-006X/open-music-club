const { test, expect } = require('./business-test');
const { PASSWORD } = require('./fixtures');
const { useIsolatedBusinessServer } = require('./isolated-server');

const port = 4332;
useIsolatedBusinessServer(test, port);

test('回忆卡片保留全选记录并支持预览、保存、下载和删除', async ({ page }) => {
  const client = page.context().request;
  async function write(url, data) {
    const csrf = await client.get('/api/security/csrf-token');
    return client.post(url, {
      headers: {
        Origin: `http://127.0.0.1:${port}`,
        'X-CSRF-Token': (await csrf.json()).csrfToken,
      },
      data,
    });
  }

  expect((await write('/api/auth/login', PASSWORD)).ok()).toBeTruthy();
  for (let sourceId = 123; sourceId < 176; sourceId++) {
    const response = await write('/api/footprint/events', {
      source: 'local',
      sourceId: String(sourceId),
      title: '全选验收歌曲',
      artist: '隔离歌手',
      durationMs: 60000,
    });
    expect(response.ok()).toBeTruthy();
  }
  await page.route('https://*.music.126.net/**', (route) => route.abort());
  await page.goto('/footprint');
  await page.locator('[data-fp-tab="studio"]').click();

  const recordsTab = page.getByRole('button', { name: '选择听歌记录', exact: true });
  const cardsTab = page.getByRole('button', { name: '查看回忆卡片', exact: true });
  const selected = page.locator('[data-fp-pick]:checked');
  const pickToday = page.getByRole('button', { name: '全选今日已听', exact: true });
  const generate = page.getByRole('button', { name: '生成回忆卡片', exact: true });
  await pickToday.click();
  await expect(selected).toHaveCount(53);
  await cardsTab.click();
  await expect(page.locator('#fp-studio-cards')).toContainText('还没有生成过卡片');
  await recordsTab.click();
  await expect(selected).toHaveCount(53);
  await page.getByRole('button', { name: '取消今日全选', exact: true }).click();
  await expect(selected).toHaveCount(0);

  await pickToday.click();
  await generate.click();
  const editor = page.locator('[data-fp-card-dialog]');
  await expect(editor).toBeVisible();
  expect((await (await client.get('/api/footprint/cards')).json()).total).toBe(0);
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(generate).toBeFocused();

  await generate.click();
  const title = '全选回忆卡片';
  await editor.locator('[data-fp-title]').fill(title);
  await page.getByRole('radio', { name: '月光蓝调' }).check();
  await editor.getByRole('button', { name: '保存回忆卡片' }).click();
  const actions = editor.getByRole('group', { name: '卡片操作' });
  await expect(actions).toBeVisible();
  await expect(editor.locator('input, fieldset')).toHaveCount(0);
  const stored = await (await client.get('/api/footprint/cards')).json();
  expect(stored.cards[0].data.trackCount).toBe(53);
  expect(stored.cards[0].data.style).toBe('sky');

  await page.keyboard.press('Escape');
  const card = page.getByRole('button', { name: title, exact: true });
  await expect(card).toBeFocused();
  await page.keyboard.press('Enter');
  const download = page.waitForEvent('download');
  await actions.getByRole('button', { name: '下载卡片' }).click();
  expect((await download).suggestedFilename()).toBe(`${title}.svg`);

  const remove = actions.getByRole('button', { name: '删除卡片' });
  const confirmation = page.locator('[data-fp-dialog]');
  await remove.click();
  await confirmation.getByRole('button', { name: '取消', exact: true }).click();
  await expect(confirmation).toBeHidden();
  await expect(editor).toBeVisible();
  await remove.click();
  await confirmation.getByRole('button', { name: '确认删除' }).click();
  await expect(card).toHaveCount(0);
  expect((await (await client.get('/api/footprint/cards')).json()).total).toBe(0);
});
