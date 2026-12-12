const { test, expect } = require('./business-test');
const { mockWorkspace } = require('./workspace-fixture');
const sharp = require('sharp');
const { readFileSync } = require('node:fs');

test.use({ deviceScaleFactor: 1 });

test('推荐架在柔光下可点选、抽出、收回并适配窄屏', async ({ page }, info) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (/THREE.WebGLProgram|GL_INVALID|Shader Error/.test(msg.text())) errors.push(msg.text());
  });
  await mockWorkspace(page);
  await expect(page.locator('[data-album-archive]')).toHaveAttribute('data-entry-phase', 'ready');
  // 仅拦截曲风数据和图片，唱片架加载生产模型与真实 WebGL。
  const styles = ['pop', 'rock', 'jazz', 'folk', 'hip-hop', 'electronic', 'rnb'];
  await page.route('**/api/netease/style/songs?*', (route) => {
    const style = new URL(route.request().url()).searchParams.get('style');
    const i = styles.indexOf(style);
    const songs =
      i === -1
        ? []
        : [
            {
              id: 100 + i,
              name: '试音曲目',
              dt: 181000,
              ar: [{ name: '隔离歌手' }],
              al: { name: '合辑', picUrl: 'https://p1.music.126.net/' + ((i % 5) + 1) + '.svg' },
            },
          ];
    return route.fulfill({ json: { code: 200, data: { songs } } });
  });
  await page.route('https://p1.music.126.net/*.svg', (route) => {
    const id = new URL(route.request().url()).pathname[1];
    const svg = readFileSync('frontend/public/images/album-placeholder-0' + id + '.svg', 'utf8');
    return route.fulfill({
      contentType: 'image/svg+xml',
      headers: { 'access-control-allow-origin': '*' },
      body: svg.replace('<svg ', '<svg width="800" height="800" '),
    });
  });
  await page.locator('[data-nav="discover"]').click();
  const shelf = page.locator('[data-discover-render]');
  await expect(shelf).toHaveAttribute('data-discover-render', '3d', { timeout: 45000 });
  const jazz = page.locator('[data-discover-album="jazz"]');
  await jazz.focus();
  await jazz.press('ArrowLeft');
  await expect(page.locator('[data-discover-album="rock"]')).toHaveAttribute(
    'data-centered',
    'true',
  );
  await page.keyboard.press('ArrowRight');
  await expect(jazz).toHaveAttribute('data-centered', 'true');
  // 等待已请求的贴图和最后一次按需绘制完成。
  async function settle() {
    await page.evaluate(async () => {
      await Promise.all(
        [...document.querySelectorAll('[data-shelf-cover] img')].map((img) => img.decode()),
      );
      for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
    });
  }
  // 先检验键盘焦点，再以鼠标浏览状态取样。
  await expect(jazz).toBeFocused();
  await page.mouse.click(710, 120);
  await settle();
  const studio = await page.screenshot({ path: info.outputPath('studio.png') });
  const cover = await jazz.locator('[data-shelf-cover]').boundingBox();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.mouse.click(cover.x + cover.width / 2, cover.y + cover.height / 2);
  await expect(page.locator('[data-discover-section="jazz"]')).toBeVisible();
  await settle();
  await page.screenshot({ path: info.outputPath('opened.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('Escape');
  await expect(jazz).toBeFocused();
  await expect(jazz).toHaveAttribute('aria-expanded', 'false');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('omc:theme-preference', { detail: 'dark' })),
  );
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await jazz.press('ArrowRight');
  await expect(page.locator('[data-discover-album="folk"]')).toHaveAttribute(
    'data-centered',
    'true',
  );
  await settle();
  await expect(shelf).toHaveAttribute('data-discover-render', '3d');
  await page.mouse.click(346, 164);
  const narrow = await page.screenshot({ path: info.outputPath('narrow.png') });
  expect(errors).toEqual([]);

  // 在固定视口取小块平均亮度，避开文字与抗锯齿边缘。
  async function light(png, left, top) {
    const data = await sharp(png)
      .extract({ left, top, width: 12, height: 4 })
      .greyscale()
      .raw()
      .toBuffer();
    return data.reduce((sum, v) => sum + v, 0) / data.length;
  }
  const upper = await light(studio, 720, 200);
  const lower = await light(studio, 720, 796);
  expect(upper).toBeLessThan(253);
  expect(lower).toBeLessThan(upper - 8);
  expect(await light(studio, 720, 807)).toBeLessThan((await light(studio, 720, 818)) - 8);
  // 「低空回声」的深灰和「无声花园」的浅绿都应保留印刷层次。
  expect(Math.abs((await light(studio, 630, 345)) - 39)).toBeLessThan(9);
  expect(Math.abs((await light(narrow, 114, 386)) - 219)).toBeLessThan(12);
});
