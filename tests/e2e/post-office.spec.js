const { test } = require('./business-test');
const { useIsolatedBusinessServer } = require('./isolated-server');
const { runPostOfficeJourney } = require('./post-office-flow');

const port = 4347;
useIsolatedBusinessServer(test, port);

test('站内好友可以在邮局寄信，收件人分别播放本地及网易云曲目', async ({ page, browser }) => {
  await runPostOfficeJourney({ page, browser }, `http://127.0.0.1:${port}`);
});
