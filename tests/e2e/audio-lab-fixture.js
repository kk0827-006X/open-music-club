const { expect } = require('./business-test');
const { mockWorkspace } = require('./workspace-fixture');
const { wave } = require('./fixtures');

function beat() {
  const samples = wave();
  for (let i = 44; i < samples.length; i += 2) {
    const t = (i - 44) / 16000;
    const hit = t % 0.5;
    const y =
      15000 * Math.sin(2 * Math.PI * 110 * t) * Math.exp(-hit * 18) +
      3000 * Math.sin(2 * Math.PI * (300 + 180 * t) * t);
    samples.writeInt16LE(Math.round(y), i);
  }
  return samples;
}

async function setup(page, initialQueue = []) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await mockWorkspace(page, 'user', initialQueue);
  const tone = beat();
  await page.route('**/api/local/music/*/stream', (r) =>
    r.fulfill({ contentType: 'audio/wav', body: tone }),
  );
  await page.locator('[data-nav="user"]').click();
  await page.locator('[data-user-tab="uploads"]').click();
  await page.locator('[data-user-play="local:1"]').click();
  await expect
    .poll(() => page.evaluate(() => window.__migrationAudios[0].currentTime))
    .toBeGreaterThan(0);
  await page.mouse.move(700, 998);
  return errors;
}

module.exports = { setup, beat };
