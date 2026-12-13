const { test, expect } = require('./business-test');
const { setup } = require('./audio-lab-fixture');

test.use({ deviceScaleFactor: 1 });
test('音频实验室实时显示、深色档案和窄屏布局', async ({ page }, info) => {
  const errors = await setup(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('[data-global-player] [data-audio-lab-open]').click();
  const lab = page.locator('[data-audio-lab]');
  await expect(lab.locator('[data-lab-status]')).toHaveText('实时采样');
  await expect
    .poll(() =>
      lab
        .locator('canvas')
        .first()
        .evaluate((c) => {
          const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          return pixels.some((v, i) => i % 4 === 0 && v > 120);
        }),
    )
    .toBe(true);
  await expect(lab.locator('dd').first()).not.toContainText('—', { timeout: 10000 });
  await lab.screenshot({ path: info.outputPath('live.png') });
  await lab.getByRole('button', { name: '生成声纹档案' }).click();
  await expect(lab.getByRole('button', { name: '导出 PNG' })).toBeVisible();
  await lab.screenshot({ path: info.outputPath('profile.png') });
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('omc:theme-preference', { detail: 'dark' })),
  );
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 740 });
    expect(await lab.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    await lab.screenshot({ path: info.outputPath('mobile-' + width + '.png') });
  }
  expect(errors).toEqual([]);
});
