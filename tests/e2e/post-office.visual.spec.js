const sharp = require('sharp');
const { test, expect, installBusinessScene } = require('./business-test');
const { useIsolatedBusinessServer } = require('./isolated-server');
const {
  preparePenpals,
  sendTrack,
  publishPostcard,
  setRouteCities,
} = require('./post-office-fixture');

const port = 4353;
const origin = `http://127.0.0.1:${port}`;
useIsolatedBusinessServer(test, port);

test('窄屏明信片动效与笔友航线地球支持减弱动态效果和主题切换', async ({ page, browser }) => {
  const recipient = await browser.newContext({ baseURL: origin, reducedMotion: 'reduce' });
  try {
    await installBusinessScene(recipient);
    const localLetter = await preparePenpals(page, recipient, origin);
    await page.goto('/footprint/post');
    const postcardId = await sendTrack(page, localLetter);
    const inbox = await recipient.newPage();
    await inbox.goto('/footprint/post');
    await publishPostcard(page.request, inbox.request, postcardId, origin);
    await inbox.setViewportSize({ width: 390, height: 720 });
    await inbox.getByRole('button', { name: /明信片/ }).click();
    const open = inbox.locator(`[data-post-card-open="${postcardId}"]`);
    const wall = inbox.getByRole('region', { name: '明信片墙' });
    const listPlay = wall.getByRole('button', { name: `播放 ${localLetter.title}` });
    await expect(listPlay.locator('[data-ui-icon="play"]')).toHaveCount(1);
    await expect(listPlay).toHaveText('▶');
    await inbox.emulateMedia({ reducedMotion: 'no-preference' });
    const sheet = inbox.locator('[data-post-wall-sheet]');
    await open.focus();
    await inbox.keyboard.press('Enter');
    const postcard = inbox.getByRole('dialog');
    await expect(postcard).toBeVisible();
    const dialogPlay = postcard.getByRole('button', { name: `播放 ${localLetter.title}` });
    await expect(dialogPlay.locator('[data-ui-icon="play"]')).toHaveCount(1);
    await expect(dialogPlay).toHaveText('▶');
    await expect
      .poll(() =>
        sheet.evaluate((element) =>
          element
            .getAnimations()
            .some((animation) =>
              animation.effect?.getKeyframes().some((frame) => frame.transform?.includes('scale(')),
            ),
        ),
      )
      .toBe(true);
    await sheet.evaluate((element) =>
      Promise.all(element.getAnimations().map((animation) => animation.finished)).then(() => {}),
    );
    const expandedHeight = await sheet.evaluate(
      (element) => element.getBoundingClientRect().height,
    );
    await inbox.mouse.click(2, 2);
    // 遮罩与卡片需要在同一帧退场，不能等弹窗卸载才隐藏遮罩。
    await expect
      .poll(() =>
        sheet.evaluate((element, height) => {
          const backdrop = element.parentElement.querySelector('.post-wall-backdrop');
          const opacity = Number(getComputedStyle(backdrop).opacity);
          return opacity > 0 && opacity < 0.95 && element.getBoundingClientRect().height < height;
        }, expandedHeight),
      )
      .toBe(true);
    await expect(postcard).toBeHidden();
    await inbox.emulateMedia({ reducedMotion: 'reduce' });
    await open.click();
    await expect(postcard).toBeVisible();
    expect(await sheet.evaluate((element) => element.getAnimations().length)).toBe(0);
    await inbox.keyboard.press('Escape');
    await expect(postcard).toBeHidden();
    await setRouteCities(page.request, inbox.request, origin);
    await inbox.getByRole('button', { name: /笔友档案/ }).click();
    const globe = inbox.getByRole('region', { name: /笔友航线总览/ });
    const canvas = globe.locator('canvas');
    await expect(canvas).toBeVisible();
    const globeCard = inbox.locator('.post-route-globe-card');
    await expect(globeCard).toHaveCSS('border-top-width', '0px');
    await expect(globeCard).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const stillGlobe = await canvas.screenshot();
    await inbox.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(async () => (await canvas.screenshot()).equals(stillGlobe)).toBe(false);
    await inbox.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(async () => (await canvas.screenshot()).equals(stillGlobe)).toBe(true);

    const beforeDrag = await canvas.screenshot();
    const bounds = await canvas.boundingBox();
    expect(bounds).not.toBeNull();
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    await inbox.mouse.move(x, y);
    await inbox.mouse.down();
    await inbox.mouse.move(x + 72, y, { steps: 6 });
    await inbox.mouse.up();
    expect((await canvas.screenshot()).equals(beforeDrag)).toBe(false);

    // 比对不透明球面中心的像素，确认换色发生在地球材质而非页面背景。
    const readGlobeCenter = async () => {
      const png = await canvas.screenshot();
      const { width, height } = await sharp(png).metadata();
      return [
        ...(await sharp(png)
          .extract({
            left: Math.floor(width / 2),
            top: Math.floor(height / 2),
            width: 1,
            height: 1,
          })
          .removeAlpha()
          .raw()
          .toBuffer()),
      ];
    };
    const lightCenter = await readGlobeCenter();
    expect(lightCenter[1]).toBeGreaterThan(lightCenter[2]);
    await inbox.evaluate(() =>
      window.dispatchEvent(new CustomEvent('omc:theme-preference', { detail: 'dark' })),
    );
    await expect(inbox.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect.poll(readGlobeCenter).not.toEqual(lightCenter);
    await inbox.evaluate(() =>
      window.dispatchEvent(new CustomEvent('omc:theme-preference', { detail: 'light' })),
    );
    await expect.poll(readGlobeCenter).toEqual(lightCenter);

    const beforeZoom = await canvas.screenshot();
    const zoomBounds = await canvas.boundingBox();
    await inbox.mouse.move(
      zoomBounds.x + zoomBounds.width / 2,
      zoomBounds.y + zoomBounds.height / 2,
    );
    await inbox.mouse.wheel(0, -240);
    await expect.poll(async () => (await canvas.screenshot()).equals(beforeZoom)).toBe(false);
    const zoomedIn = await canvas.screenshot();
    await inbox.mouse.wheel(0, 240);
    await expect.poll(async () => (await canvas.screenshot()).equals(zoomedIn)).toBe(false);
  } finally {
    await recipient.close();
  }
});
