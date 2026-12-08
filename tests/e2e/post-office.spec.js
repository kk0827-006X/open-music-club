const { test, expect, installBusinessScene } = require('./business-test');
const { useIsolatedBusinessServer } = require('./isolated-server');
const { AVATAR, PASSWORD, CLOUD, wave } = require('./fixtures');

const port = 4347;
const origin = `http://127.0.0.1:${port}`;
useIsolatedBusinessServer(test, port);

async function secureHeaders(api) {
  const token = await api.get('/api/security/csrf-token');
  expect(token.ok()).toBe(true);
  return { Origin: origin, 'X-CSRF-Token': (await token.json()).csrfToken };
}

async function login(api, account) {
  const response = await api.post('/api/auth/login', {
    headers: await secureHeaders(api),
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
  expect((await response.json()).letter.track.source).toBe(source);
  await expect(composer).toBeHidden();
}

async function readAndPlay(page, { title, note, mediaUrl }) {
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

test('站内好友可以在邮局寄信，收件人分别播放本地及网易云曲目', async ({ page, browser }) => {
  const recipient = await browser.newContext({ baseURL: origin, reducedMotion: 'reduce' });
  try {
    await installBusinessScene(recipient);
    await Promise.all([login(page.request, AVATAR), login(recipient.request, PASSWORD)]);
    const application = await page.request.post('/api/me/friends/requests', {
      headers: await secureHeaders(page.request),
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
        headers: await secureHeaders(recipient.request),
        data: { action: 'accept' },
      },
    );
    expect(accepted.status()).toBe(204);

    const title = '邮局验收曲目';
    const uploaded = await page.request.post('/api/local/music', {
      headers: await secureHeaders(page.request),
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
    await page.goto('/post');
    // 顶部品牌字标保持可见，左侧导航 4 项且分隔线可交互。
    await expect(page.locator('.archive-brand')).toBeVisible();
    await expect(page.locator('.post-office-page .sidebar-divider')).toBeVisible();
    await expect(page.locator('[data-post-tab]')).toHaveCount(4);

    await sendTrack(page, localLetter);
    await sendTrack(page, neteaseLetter);
    await expect(page.locator('[data-mailbox-box="out"]')).toHaveAttribute('aria-pressed', 'true');

    const inbox = await recipient.newPage();
    await inbox.goto('/post');
    await readAndPlay(inbox, localLetter);
    await readAndPlay(inbox, neteaseLetter);
  } finally {
    await recipient.close();
  }
});
