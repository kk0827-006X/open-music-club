const { expect } = require('@playwright/test');
const { AVATAR, PASSWORD, wave } = require('./fixtures');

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

async function preparePenpals(page, recipient, origin) {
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
  return {
    title,
    note: '这是本地曲目。',
    source: 'local',
    mediaUrl: track.streamUrl,
  };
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

async function publishPostcard(sender, recipient, postcardId, origin) {
  for (const [api, data] of [
    [sender, { pubSenderOk: true }],
    [recipient, { pubRecipientOk: true }],
  ]) {
    const consent = await api.patch(`/api/post/letters/${postcardId}`, {
      headers: await secureHeaders(api, origin),
      data,
    });
    expect(consent.status()).toBe(200);
  }
}

async function setRouteCities(sender, recipient, origin) {
  for (const [api, cityId] of [
    [sender, 'beijing'],
    [recipient, 'shanghai'],
  ]) {
    const saved = await api.put('/api/post/settings', {
      headers: await secureHeaders(api, origin),
      data: { cityId },
    });
    expect(saved.status()).toBe(200);
  }
}

module.exports = { preparePenpals, sendTrack, publishPostcard, setRouteCities };
