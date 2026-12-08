const { test, expect } = require('./business-test');
const { wave } = require('./fixtures');

async function prepare(page, authenticated = true) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const auth = { authenticated };
  await page.route('https://*.music.126.net/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#987654"/></svg>',
    }),
  );
  await page.addInitScript(() => {
    const Original = window.Audio;
    window.__routingAudios = [];
    window.Audio = function (...args) {
      const audio = new Original(...args);
      window.__routingAudios.push(audio);
      return audio;
    };
    window.Audio.prototype = Original.prototype;
  });

  const track = {
    source: 'local',
    sourceId: '1',
    trackKey: 'local:1',
    title: '路由验收音频',
    artists: [{ name: '隔离歌手' }],
    album: { name: '验收' },
    durationMs: 60000,
    coverUrl: null,
    playable: true,
  };
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    let body = { success: true };
    if (url.pathname === '/api/auth/me')
      body = {
        authenticated: auth.authenticated,
        user: auth.authenticated ? { id: 1, email: 'routing@example.test', role: 'user' } : null,
      };
    else if (url.pathname === '/api/auth/login') auth.authenticated = true;
    else if (url.pathname === '/api/auth/logout') auth.authenticated = false;
    else if (url.pathname === '/api/security/csrf-token')
      body = { csrfToken: 'isolated-routing-csrf' };
    else if (url.pathname === '/api/local/music/1/stream')
      return route.fulfill({ contentType: 'audio/wav', body: wave() });
    else if (url.pathname === '/api/me/queue') body = { tracks: [track] };
    else if (url.pathname === '/api/me/profile')
      body = { profile: { id: 1, nickname: '路由验收', avatarUrl: null } };
    else if (url.pathname === '/api/me/playlists') body = { playlists: [] };
    else if (url.pathname === '/api/me/likes') body = { tracks: [] };
    else if (url.pathname.startsWith('/api/me/likes/')) body = { liked: false };
    else if (url.pathname === '/api/local/music') body = { success: true, tracks: [track] };
    else if (url.pathname === '/api/me/recent-played') body = { tracks: [track] };
    else if (url.pathname === '/api/netease/search') body = { code: 200, result: { songs: [] } };
    else if (url.pathname === '/api/me/blind-box/styles') body = { styles: [], total: 1 };
    else if (url.pathname === '/api/me/blind-box/boxes') body = { boxes: [], total: 0 };
    else if (url.pathname === '/api/me/blind-box/draw')
      body = {
        success: true,
        box: {
          id: 1,
          style: 'all',
          styleLabel: '全部',
          trackCount: 1,
          favorited: false,
          createdAt: '2026-12-08 00:00:00',
          tracks: [
            {
              ...track,
              key: track.trackKey,
              artist: '隔离歌手',
              album: '验收',
              title: '盲盒验收曲目',
              style: 'other',
              styleLabel: '综合',
            },
          ],
        },
      };
    else if (url.pathname === '/api/footprint/timeline')
      body = { events: [], total: 0, timezoneOffsetMinutes: 480 };
    else if (url.pathname.includes('/album')) body = { code: 200, songs: [] };
    await route.fulfill({ json: body });
  });
  return { auth, errors };
}
const view = (page) => page.locator('[data-album-archive]');
async function expectPage(page, name) {
  await expect(page).toHaveURL(new RegExp(`/${name}$`));
  const parent = name.split('/')[0];
  await expect(view(page)).toHaveAttribute('data-view', parent === 'library' ? 'archive' : parent);
  await expect(view(page)).toHaveAttribute('data-entry-phase', 'ready', { timeout: 60000 });
  if (parent !== 'library') await expect(page.locator(`[data-${parent}-page]`)).toBeVisible();
  if (name === 'user/uploads') await expect(page.locator('[data-user-open-upload]')).toBeVisible();
  if (name === 'user/uploads/new')
    await expect(page.locator('[data-user-upload-form]')).toBeVisible();

  await expect(page.locator('[data-archive-navigation]')).not.toHaveAttribute('inert', '');
  await expect(page.locator('[data-nav="library"]')).toBeInViewport();
  await expect(page.locator('[data-entry-start]')).toHaveCount(0);
  await expect(page.locator('[data-authorized-stage]')).toHaveCount(0);
}

test('工作区和上传子路由支持直达、刷新、前进后退；切页保留正在播放的唯一音频', async ({
  page,
  request,
}, info) => {
  const { errors } = await prepare(page);
  for (const [path, name] of [
    ['upload', 'user/uploads/new'],
    ['user/uploads', 'user/uploads'],
    ['user', 'user'],
    ['footprint', 'footprint'],
    ['library', 'library'],
  ]) {
    expect((await page.goto(`/${path}`)).status()).toBe(200);
    await expectPage(page, name);
    await page.reload();
    await expectPage(page, name);
    expect(await page.evaluate(() => window.__routingAudios.length)).toBe(1);
  }
  await page.mouse.move(700, 998);
  await page.locator('[data-player-queue-toggle]').click();
  await page.locator('[data-player-queue-panel] [data-queue-play]').click();
  await expect.poll(() => page.evaluate(() => window.__routingAudios[0]?.paused)).toBe(false);
  await page.locator('[data-nav="discover"]').click();
  await expect(page).toHaveURL(/\/discover$/);
  await expect(view(page)).toHaveAttribute('data-view', 'discover');
  const recommend = page.getByRole('tab', { name: '推荐', exact: true });
  const blindBox = page.getByRole('tab', { name: '音乐盲盒', exact: true });
  await expect(recommend).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: '最近上传' })).toBeVisible();
  await blindBox.click();
  const draw = page.getByRole('button', { name: '抽取', exact: true });
  await expect(draw).toBeVisible();
  await draw.click();
  const result = page.getByRole('button', { name: '播放 盲盒验收曲目' });
  await expect(result).toBeVisible();
  await recommend.click();
  await expect(result).toBeHidden();
  await blindBox.click();
  await expect(result).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__routingAudios[0]?.paused)).toBe(false);
  await page.locator('[data-nav="user"]').click();
  await expectPage(page, 'user');
  await page.locator('[data-user-tab="uploads"]').click();
  await expectPage(page, 'user/uploads');
  await page.locator('[data-user-open-upload]').click();
  await expectPage(page, 'user/uploads/new');
  await page.locator('[data-nav="footprint"]').click();
  await expectPage(page, 'footprint');
  await page.goBack();
  await expectPage(page, 'user/uploads/new');
  await page.goBack();
  await expectPage(page, 'user/uploads');
  await page.goForward();
  await expectPage(page, 'user/uploads/new');
  expect(await page.evaluate(() => window.__routingAudios.length)).toBe(1);
  await expect
    .poll(() => page.evaluate(() => window.__routingAudios[0].currentTime))
    .toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__routingAudios[0].paused)).toBe(false);

  expect((await request.get('/assets/missing-router-chunk.js')).status()).toBe(404);
  const missingApi = await request.get('/api/route-does-not-exist');
  expect(missingApi.status()).toBe(404);
  expect(missingApi.headers()['content-type']).toContain('application/json');
  expect(errors).toEqual([]);
});

test('登录后回到原页面，退出后刷新不放行；外站返回参数及未知地址安全处理', async ({ page }) => {
  const { errors } = await prepare(page, false);
  await page.goto('/footprint');
  await expect(page).toHaveURL(/\/login\?next=%2Ffootprint$/);
  await page.getByLabel(/邮箱地址/).fill('routing@example.test');
  await page.locator('#password').fill('Isolated-routing-only1!');
  await page.getByRole('button', { name: '验证身份', exact: true }).click();
  await expectPage(page, 'footprint');
  await page.locator('[data-nav="user"]').click();
  await expectPage(page, 'user');
  await page.locator('[data-nav="footprint"]').click();
  await expectPage(page, 'footprint');
  await page.locator('[data-nav="settings"]').click();
  await page.getByRole('button', { name: '账号与安全', exact: true }).click();
  await page.getByRole('button', { name: /退出登录/ }).click();
  await expect(page.locator('[data-login-form]')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/login\?next=%2Fuser$/);
  await expect(page.locator('[data-login-form]')).toBeVisible();
  await expect(view(page)).toHaveCount(0);
  await page.goto('/footprint');
  await expect(page.locator('[data-login-form]')).toBeVisible();
  await expect(view(page)).toHaveCount(0);
  await page.goto('/login?next=https%3A%2F%2Fevil.test');
  await page.getByLabel(/邮箱地址/).fill('routing@example.test');
  await page.locator('#password').fill('Isolated-routing-only1!');
  await page.getByRole('button', { name: '验证身份', exact: true }).click();
  await expectPage(page, 'library');
  await page.goto('/future-feature');
  await expect(page.getByRole('heading', { name: '页面不存在' })).toBeVisible();
  await page.getByRole('link', { name: '返回音乐库' }).click();
  await expectPage(page, 'library');
  await page.goto('/admin/applications');
  await expect(page.getByRole('heading', { name: '无权访问申请审核' })).toBeVisible();
  expect(errors).toEqual([]);
});
