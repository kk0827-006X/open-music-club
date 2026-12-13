const { test, expect } = require('@playwright/test');
const { mockWorkspace } = require('./workspace-fixture');
const { installBusinessScene } = require('./business-test');

test.use({ deviceScaleFactor: 1 });
for (const compact of [false, true]) {
  test(
    compact
      ? '窄屏深色唱片机在无 WebGL 时可用，减少动效直接揭晓'
      : '唱片机显示实体封套并逐首揭晓，切出再返回保留曲目',
    async ({ page }, info) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      // 只替换档案墙，盲盒图形和抽取流程走真实生产构建。
      await installBusinessScene(page.context());
      await mockWorkspace(page);
      await expect(page.locator('[data-album-archive]')).toHaveAttribute(
        'data-entry-phase',
        'ready',
      );
      await page.locator('[data-nav="discover"]').click();
      if (compact) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => {
          window.dispatchEvent(new CustomEvent('omc:theme-preference', { detail: 'dark' }));
          const original = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (type, ...args) {
            if (this.hasAttribute('data-blind-box-machine') && type === 'webgl2') return null;
            return original.call(this, type, ...args);
          };
        });
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      } else await page.emulateMedia({ reducedMotion: 'no-preference' });
      const draws = [];
      const tracks = [1, 2, 3].map((i) => ({
        key: 'local:' + i,
        source: 'local',
        sourceId: String(i),
        available: true,
        title: '盲盒测试曲目 ' + i,
        artist: '隔离歌手',
        album: '档案选辑',
        coverUrl: null,
        durationMs: 125000,
        duration: '2:05',
        style: 'other',
        styleLabel: '综合',
      }));
      const box = {
        id: 9,
        trackCount: 3,
        tracks,
        favorited: false,
        style: 'all',
        styleLabel: '全部',
        createdAt: '2026-12-08 00:00:00',
      };
      await page.route('**/api/me/blind-box/draw', (route) => {
        draws.push(route.request().postDataJSON());
        return route.fulfill({ json: { box } });
      });
      await page.route('**/api/me/blind-box/boxes/9/favorite', (route) =>
        route.fulfill({ json: { box: { ...box, favorited: true } } }),
      );
      await page.route('**/api/me/blind-box/ranking?*', (route) =>
        route.fulfill({
          json: {
            entries: tracks.map((t, i) => ({
              ...t,
              rank: i + 1,
              drawCount: 20 - i,
              favoriteCount: 10 - i,
            })),
          },
        }),
      );
      const tab = page.getByRole('tab', { name: '音乐盲盒', exact: true });
      await tab.click();
      const machine = page.locator('[data-blind-box-machine]');
      await expect(machine).toHaveAttribute('data-renderer', compact ? 'canvas' : 'webgl');
      await expect.poll(() => machine.evaluate((c) => c.width)).toBeGreaterThan(300);
      const area = page.locator('[data-blind-box-page]');
      const fits = () => area.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      await expect.poll(fits).toBe(true);
      await page.screenshot({ path: info.outputPath('selector.png') });
      const button = page.locator('[data-blind-box-draw]');
      await button.click();
      if (!compact) {
        await expect(button).toBeDisabled();
        await expect(page.locator('[data-blind-box-focus]')).toBeVisible();
      }
      await expect(page.locator('[data-blind-box-card]')).toHaveCount(3);
      await expect(button).toBeEnabled();
      expect(draws).toEqual([{ style: 'all', count: 3 }]);
      await expect(page.locator('[data-blind-box-focus]')).toHaveCount(0);
      await page.getByRole('button', { name: /查看本箱曲目/ }).click();
      await expect(page.locator('[data-blind-box-result]')).toBeFocused();
      await expect(page.locator('[data-blind-box-card]').first()).toBeInViewport();
      await expect(page.locator('[data-nav="discover"]')).toBeInViewport();
      await page.locator('[data-blind-box-save]').click();
      await expect(page.locator('[data-blind-box-save]')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('[data-nav="discover"]')).toBeInViewport();
      if (!compact) await expect(page.locator('[data-blind-box-tab="ranking"]')).toBeInViewport();
      await page.locator('[data-blind-box-tab="ranking"]').click();
      await expect(page.locator('[data-blind-box-rank-play]')).toHaveCount(3);
      await expect(page.locator('[data-nav="discover"]')).toBeInViewport();
      const tabs = await tab.boundingBox();
      const content = await area.boundingBox();
      expect(content.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
      for (const selector of ['[data-blind-box-play]', '[data-blind-box-enqueue]']) {
        const action = page.locator(selector).first();
        await expect(action).toHaveAccessibleName(/盲盒测试曲目/);
        expect(
          await action.evaluate(
            (node) =>
              node.scrollHeight <= node.clientHeight && node.scrollWidth <= node.clientWidth,
          ),
        ).toBe(true);
      }
      await expect.poll(fits).toBe(true);
      await page.screenshot({ path: info.outputPath('results.png') });
      await page.getByRole('tab', { name: '推荐', exact: true }).click();
      await expect(machine).toBeHidden();
      await tab.click();
      await expect(machine).toBeVisible();
      await expect(page.locator('[data-blind-box-card]')).toHaveCount(3);
      expect(await page.evaluate(() => window.__migrationAudios.length)).toBe(1);
      expect(errors).toEqual([]);
    },
  );
}

test.describe('我的盲盒左滑', () => {
  test.use({ hasTouch: true });
  test('短滑回弹、横滑互斥，只有点垃圾桶才取消收藏', async ({ page }, info) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await installBusinessScene(page.context());
    await mockWorkspace(page);
    await expect(page.locator('[data-album-archive]')).toHaveAttribute('data-entry-phase', 'ready');
    await page.locator('[data-nav="discover"]').click();
    const calls = [];
    const names = ['普选', '无声花园', '低空回声', '潮汐信号', '晨光'];
    let saved = Array.from({ length: 9 }, (_, i) => ({
      id: i + 1,
      style: 'all',
      styleLabel: '全部',
      trackCount: 3,
      titles: [names[i % 5]],
      createdAt: '2026-12-12 13:09:00',
      covers: [1, 2, 3].map((n) => '/api/local/music/' + (((n + i) % 5) + 1) + '/cover'),
      favoritedAt: '2026-12-12 13:10:00',
    }));
    const fullBox = (id, favorited) => {
      const item = saved.find((entry) => entry.id === id);
      return {
        ...item,
        favorited,
        tracks: item.covers.map((coverUrl, i) => ({
          key: 'local:' + (i + 1),
          source: 'local',
          sourceId: String(i + 1),
          title: names[i],
          artist: '隔离歌手',
          album: '测试合辑',
          coverUrl,
          available: true,
          style: 'other',
          styleLabel: '综合',
          durationMs: 125000,
          duration: '2:05',
        })),
      };
    };
    await page.route('**/api/local/music/*/cover', (route) => {
      const id = new URL(route.request().url()).pathname.split('/').at(-2);
      return route.fulfill({
        path: 'frontend/public/images/album-placeholder-0' + id + '.svg',
        contentType: 'image/svg+xml',
      });
    });
    await page.route('**/api/me/blind-box/boxes?*', (route) =>
      route.fulfill({ json: { boxes: saved, total: saved.length } }),
    );
    await page.route('**/api/me/blind-box/boxes/*', (route) => {
      const id = Number(new URL(route.request().url()).pathname.split('/').at(-1));
      calls.push(['open', id]);
      return route.fulfill({ json: { box: fullBox(id, true) } });
    });
    await page.route('**/api/me/blind-box/boxes/*/favorite', async (route) => {
      const id = Number(new URL(route.request().url()).pathname.split('/').at(-2));
      calls.push([route.request().method(), id]);
      const updated = fullBox(id, false);
      saved = saved.filter((b) => b.id !== id);
      return route.fulfill({ json: { box: updated } });
    });
    await page.getByRole('tab', { name: '音乐盲盒', exact: true }).click();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const open = (id) => page.locator('[data-blind-box-open="' + id + '"]');
    const trash = (id) => page.locator('[data-blind-box-unfavorite="' + id + '"]');
    const panel = page.getByRole('complementary', { name: '盲盒收藏与榜单' });
    const offset = async (id) =>
      open(id).evaluate((el) =>
        Math.round(el.getBoundingClientRect().left - el.closest('li').getBoundingClientRect().left),
      );
    async function point(id) {
      const r = await open(id).evaluate((el) => el.closest('li').getBoundingClientRect().toJSON());
      return { x: Math.round(r.left + r.width * 0.62), y: Math.round(r.top + r.height / 2) };
    }
    async function drag(id, distance) {
      const { x, y } = await point(id);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + distance, y, { steps: 5 });
      await page.mouse.up();
    }
    await expect(open(1)).toBeVisible();
    await expect(trash(1)).not.toBeInViewport();
    await drag(1, -25);
    await expect.poll(() => offset(1)).toBe(0);
    await drag(1, -165);
    await expect.poll(() => offset(1)).toBe(-84);
    await expect(trash(1)).toBeInViewport();
    await expect(trash(1).locator('[data-ui-icon="trash"]')).toBeVisible();
    await page.mouse.move(30, 30);
    await panel.screenshot({ path: info.outputPath('swipe.png') });
    await drag(2, -92);
    await expect.poll(() => offset(1)).toBe(0);
    await expect.poll(() => offset(2)).toBe(-84);
    await drag(2, 64);
    await expect.poll(() => offset(2)).toBe(0);
    const p = await point(1);
    await page.mouse.move(p.x, p.y);
    await page.mouse.wheel(72, 0);
    await expect.poll(() => offset(1)).toBe(-84);
    await page.mouse.click(703, 115);
    await expect.poll(() => offset(1)).toBe(0);
    expect(calls).toEqual([]);
    await open(1).click();
    await expect.poll(() => calls).toEqual([['open', 1]]);
    await expect(open(1)).toBeEnabled();
    await expect(page.locator('[data-blind-box-save]')).toHaveAttribute('aria-pressed', 'true');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .locator('[data-blind-box-panel-body]')
      .evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const touch = await page.context().newCDPSession(page);
    async function swipe(id, dx, dy, cancel = false) {
      const { x, y } = await point(id);
      const send = (type, points) =>
        touch.send('Input.dispatchTouchEvent', { type, touchPoints: points });
      await send('touchStart', [{ x, y }]);
      for (let n = 1; n <= 5; n++)
        await send('touchMove', [{ x: x + (dx * n) / 5, y: y + (dy * n) / 5 }]);
      await send(cancel ? 'touchCancel' : 'touchEnd', []);
    }
    await swipe(1, -70, 0, true);
    await expect.poll(() => offset(1)).toBe(0);
    await swipe(1, -112, 4);
    await expect.poll(() => offset(1)).toBe(-84);
    expect(calls).toEqual([['open', 1]]);
    await trash(1).tap();
    await expect(open(1)).toHaveCount(0);
    await expect(panel).toContainText('收藏 8 箱');
    await expect(page.locator('[data-blind-box-save]')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-blind-box-card]')).toHaveCount(3);
    await swipe(4, 4, -95);
    await expect
      .poll(() => page.locator('[data-blind-box-panel-body]').evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    expect(calls).toEqual([
      ['open', 1],
      ['DELETE', 1],
    ]);
    expect(errors).toEqual([]);
  });
});
