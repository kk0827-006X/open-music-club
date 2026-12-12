const { expect, installBusinessScene } = require('./business-test');
const { AVATAR, PASSWORD, CLOUD, wave } = require('./fixtures');

async function secureHeaders(api, origin) {
  const token = await api.get('/api/security/csrf-token');
  expect(token.ok()).toBe(true);
  return { Origin: origin, 'X-CSRF-Token': (await token.json()).csrfToken };
}

async function login(api, account, origin) {
  const response = await api.post('/api/auth/login', {
    headers: await secureHeaders(api, origin),
    data: account,
  });
  expect(response.status()).toBe(200);
}

async function sendTrack(page, { title, note, source }) {
  await expect(page.locator('[data-post-new]')).toHaveCount(1);
  await page.locator('[data-post-new]').click();
  const composer = page.getByRole('region', { name: '撰写信件' });
  await expect(composer).toBeVisible();
  await composer.getByLabel(/收信人/).selectOption({ label: '密码流程验收成员' });
  if (source === 'netease') {
    await composer.getByRole('button', { name: '网易云' }).click();
    await composer.getByRole('searchbox', { name: '搜索歌曲' }).fill(title);
  }
  await composer.getByRole('button', { name: new RegExp(title) }).click();
  await composer.locator('[data-compose-note]').fill(note);
  const sent = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/post/letters' &&
      response.request().method() === 'POST',
  );
  await composer.getByRole('button', { name: '寄出', exact: true }).click();
  const response = await sent;
  expect(response.status()).toBe(201);
  const { letter } = await response.json();
  expect(letter.track.source).toBe(source);
  await expect(composer).toBeHidden();
  return letter.id;
}

async function readAndPlay(page, { title, note, mediaUrl }, origin) {
  await page
    .getByRole('region', { name: '信件列表' })
    .getByRole('button', { name: new RegExp(title) })
    .click();
  const detail = page.getByRole('region', { name: '信件内容' });
  await expect(detail.getByText(note)).toBeVisible();
  const streamed = page.waitForRequest(
    (request) => request.url() === new URL(mediaUrl, origin).href,
  );
  await detail.getByRole('button', { name: '播放这首歌' }).click();
  await streamed;
}

async function runPostOfficeJourney(
  { page, browser },
  origin,
  { verifyPostcardMotion, verifyGlobeAppearance } = {},
) {
  const recipient = await browser.newContext({ baseURL: origin, reducedMotion: 'reduce' });
  try {
    await installBusinessScene(recipient);
    await Promise.all([
      login(page.request, AVATAR, origin),
      login(recipient.request, PASSWORD, origin),
    ]);
    const application = await page.request.post('/api/me/friends/requests', {
      headers: await secureHeaders(page.request, origin),
      data: { email: PASSWORD.email },
    });
    expect(application.status()).toBe(202);
    const received = await recipient.request.get('/api/me/friends/requests/incoming');
    expect(received.status()).toBe(200);
    const { requests } = await received.json();
    expect(requests).toHaveLength(1);
    const accepted = await recipient.request.patch(
      `/api/me/friends/requests/incoming/${requests[0].id}`,
      {
        headers: await secureHeaders(recipient.request, origin),
        data: { action: 'accept' },
      },
    );
    expect(accepted.status()).toBe(204);

    const title = '邮局验收曲目';
    const uploaded = await page.request.post('/api/local/music', {
      headers: await secureHeaders(page.request, origin),
      multipart: {
        title,
        artist: '合成歌手',
        file: { name: 'post-office.wav', mimeType: 'audio/wav', buffer: wave() },
      },
    });
    expect(uploaded.status()).toBe(201);
    const { track } = await uploaded.json();
    const neteaseMedia = 'https://e2e.music.126.net/audio.wav';
    const localLetter = {
      title,
      note: '这是本地曲目。',
      source: 'local',
      mediaUrl: track.streamUrl,
    };
    const neteaseLetter = {
      title: CLOUD.name,
      note: '这是网易云曲目。',
      source: 'netease',
      mediaUrl: neteaseMedia,
    };
    await recipient.route(neteaseMedia, (route) =>
      route.fulfill({ contentType: 'audio/wav', body: wave() }),
    );
    await page.goto('/footprint');
    await expect(page.locator('[data-nav="post"]')).toHaveCount(0);
    const sidebar = page.locator('.footprint-page .fp-sidebar');
    const menu = sidebar.getByRole('navigation', { name: '音乐足迹功能' });
    const menuButtons = menu.getByRole('button');
    await expect(menuButtons).toHaveCount(8);
    expect(
      await menuButtons.evaluateAll((buttons) =>
        buttons.map((button) => button.dataset.fpTab ?? button.dataset.postTab),
      ),
    ).toEqual([
      'timeline',
      'milestone',
      'studio',
      'square',
      'inbox',
      'gallery',
      'penpals',
      'trash',
    ]);
    await expect(sidebar.getByText('乐笺邮局')).toHaveCount(0);
    await expect(sidebar.getByText('把一首歌和一句话')).toHaveCount(0);
    await page.locator('[data-post-tab="gallery"]').click();
    await expect(page).toHaveURL(/\/footprint\/post$/);
    await expect(page.locator('[data-nav="footprint"]')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-post-tab="gallery"]')).toHaveAttribute('aria-current', 'page');
    await page.locator('[data-post-tab="inbox"]').click();
    // 邮局沿用足迹的外框，四个栏目保留在共用侧栏内。
    await expect(page.locator('.archive-brand')).toBeVisible();
    await expect(page.locator('.footprint-page .sidebar-divider')).toBeVisible();
    await expect(page.locator('.footprint-page [data-post-page]')).toBeVisible();
    await expect(page.locator('.post-office-page .sidebar-divider')).toHaveCount(0);
    await expect(page.locator('[data-post-tab]')).toHaveCount(4);

    const postcardId = await sendTrack(page, localLetter);
    await sendTrack(page, neteaseLetter);
    await expect(page.locator('[data-mailbox-box="out"]')).toHaveAttribute('aria-pressed', 'true');

    const inbox = await recipient.newPage();
    await inbox.goto('/post');
    await expect(inbox).toHaveURL(/\/footprint\/post$/);
    await readAndPlay(inbox, localLetter, origin);
    await readAndPlay(inbox, neteaseLetter, origin);

    // 双方同意后，窄屏可展开明信片，关闭后焦点回到列表。
    for (const [api, data] of [
      [page.request, { pubSenderOk: true }],
      [inbox.request, { pubRecipientOk: true }],
    ]) {
      const consent = await api.patch(`/api/post/letters/${postcardId}`, {
        headers: await secureHeaders(api, origin),
        data,
      });
      expect(consent.status()).toBe(200);
    }
    await inbox.setViewportSize({ width: 390, height: 720 });
    await inbox.getByRole('button', { name: /明信片/ }).click();
    const open = inbox.locator(`[data-post-card-open="${postcardId}"]`);
    const wall = inbox.getByRole('region', { name: '明信片墙' });
    await expect(open).toContainText(`NO.${String(postcardId).padStart(4, '0')}`);
    await expect(wall.getByText(localLetter.note)).toHaveCount(0);
    const listPlay = wall.getByRole('button', { name: `播放 ${localLetter.title}` });
    await expect(listPlay.locator('[data-ui-icon="play"]')).toHaveCount(1);
    await expect(listPlay).toHaveText('▶');
    await open.focus();
    await inbox.keyboard.press('Enter');
    const postcard = inbox.getByRole('dialog');
    await expect(postcard).toBeVisible();
    await expect(postcard.getByText(localLetter.note)).toBeVisible();
    await expect(postcard.locator('[data-modal-close]')).toHaveCount(0);
    const dialogPlay = postcard.getByRole('button', { name: `播放 ${localLetter.title}` });
    await expect(dialogPlay.locator('[data-ui-icon="play"]')).toHaveCount(1);
    await expect(dialogPlay).toHaveText('▶');
    await inbox.mouse.click(2, 2);
    await expect(postcard).toBeHidden();
    await expect(open).toBeFocused();
    await open.click();
    await inbox.keyboard.press('Escape');
    await expect(postcard).toBeHidden();
    await expect(open).toBeFocused();
    await verifyPostcardMotion?.(inbox, open, postcard);
    await expect(wall.getByText('邮票、信纸与邮戳')).toHaveCount(0);

    for (const [api, cityId] of [
      [page.request, 'beijing'],
      [inbox.request, 'shanghai'],
    ]) {
      const saved = await api.put('/api/post/settings', {
        headers: await secureHeaders(api, origin),
        data: { cityId },
      });
      expect(saved.status()).toBe(200);
    }
    await inbox.getByRole('button', { name: /笔友档案/ }).click();
    const globe = inbox.getByRole('region', { name: /笔友航线总览/ });
    const canvas = globe.locator('canvas');
    await expect(canvas).toBeVisible();
    await verifyGlobeAppearance?.(inbox, canvas);

    const summary = inbox.getByText('1 条航线 · 2 封信');
    await expect(summary).toBeVisible();
    await summary.click();
    await expect(inbox.locator('[data-route-city]')).toHaveCount(1);
    const groupedRoute = inbox.locator('[data-route-city="beijing"]');
    await expect(groupedRoute).toHaveText('上海 ↔ 北京 · 2 封');
    const heading = inbox.locator('.post-penpals header');
    const city = heading.getByRole('combobox', { name: '所在城市' });
    const cityText = heading.locator('.post-city-control > span');
    await expect(cityText).toHaveText('上海·中国');
    await expect(inbox.getByText('仅用于笔友航线的里程统计，可随时修改')).toHaveCount(0);
    await city.selectOption('hangzhou');
    await expect(cityText).toHaveText('杭州·中国');
    await expect(groupedRoute).toHaveText('杭州 ↔ 北京 · 2 封');
    await inbox.getByRole('button', { name: /查看往来/ }).click();
    await expect(inbox.getByRole('button', { name: '查看往来信件' })).toBeVisible();
    await expect(inbox.locator('.post-route header').getByRole('combobox')).toHaveValue('hangzhou');
    await expect(canvas).toHaveCount(0);
  } finally {
    await recipient.close();
  }
}

module.exports = { runPostOfficeJourney };
