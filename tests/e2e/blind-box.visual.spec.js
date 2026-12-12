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
