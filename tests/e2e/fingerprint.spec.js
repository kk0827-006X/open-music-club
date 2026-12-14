const { test, expect } = require('./business-test');
const { setup, beat } = require('./audio-lab-fixture');
test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: [
      '--enable-unsafe-swiftshader',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  },
});

test('听歌识曲直接选择文件、录音十秒、取消与离开释放麦克风', async ({ page }) => {
  const errors = await setup(page);
  const queries = [];
  await page.route('**/api/fingerprint/library', (route) =>
    route.fulfill({ json: { success: true, list: [{ title: '起风了' }, { title: '开始懂了' }] } }),
  );
  await page.route('**/api/fingerprint/match', (route) => {
    const req = route.request();
    queries.push({ token: req.headers()['x-csrf-token'], body: req.postDataJSON() });
    return route.fulfill({
      json:
        queries.length === 1
          ? {
              success: true,
              accepted: true,
              channel: 'fingerprint',
              best: { title: '起风了', offsetSec: 12 },
            }
          : { success: true, accepted: false },
    });
  });
  await page.evaluate(() => {
    const devices = navigator.mediaDevices;
    const capture = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async (opts) => {
      const stream = await capture(opts);
      window.testMic = stream.getAudioTracks()[0];
      return stream;
    };
  });
  await page.locator('[data-global-player] [data-audio-lab-open]').click();
  const lab = page.getByRole('dialog', { name: '音频实验室' });
  const button = (name) => lab.getByRole('button', { name, exact: true });
  await button('听歌识曲').click();
  await expect(lab).toContainText('开始懂了');
  const buffer = beat();
  await lab
    .locator('input[type=file]')
    .setInputFiles({ name: '私有样本.wav', mimeType: 'audio/wav', buffer });
  await expect(lab).toContainText('指纹匹配');
  expect(queries[0].token).toBe('isolated-csrf');
  expect(Object.keys(queries[0].body).sort()).toEqual(['chroma', 'hashes']);
  expect(queries[0].body.hashes.length).toBeGreaterThan(0);
  const ended = async () =>
    expect.poll(() => page.evaluate(() => window.testMic.readyState)).toBe('ended');
  const record = async () => {
    await button('录音 10 秒').click();
    await expect(lab).toContainText('正在录音');
  };
  await record();
  await expect(lab).toContainText('未匹配到库内歌曲', { timeout: 20000 });
  await ended();
  await record();
  await button('取消识别').click();
  await ended();
  await record();
  await button('返回音频实验室').click();
  await ended();
  await expect(button('生成声纹档案')).toBeVisible();
  expect(queries.length).toBe(2);
  expect(errors).toEqual([]);
});
