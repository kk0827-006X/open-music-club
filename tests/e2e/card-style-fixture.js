const { expect } = require('@playwright/test');
const { PASSWORD } = require('./fixtures');

async function seedCardStyle(page, origin) {
  const client = page.context().request;
  async function write(url, data) {
    const csrf = await client.get('/api/security/csrf-token');
    return client.post(url, {
      headers: { Origin: origin, 'X-CSRF-Token': (await csrf.json()).csrfToken },
      data,
    });
  }
  expect((await write('/api/auth/login', PASSWORD)).ok()).toBeTruthy();
  for (let sourceId = 123; sourceId < 176; sourceId++) {
    expect(
      (
        await write('/api/footprint/events', {
          source: 'local',
          sourceId: String(sourceId),
          title: '配色验收歌曲',
          artist: '隔离歌手',
          durationMs: 60000,
        })
      ).ok(),
    ).toBeTruthy();
  }
  await page.route('https://*.music.126.net/**', (route) => route.abort());
  return { client, write };
}

module.exports = { seedCardStyle };
