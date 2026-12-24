import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const executable = process.argv[2];
assert.ok(executable, '请指定已安装客户端的可执行文件');
const profile = await mkdtemp(join(tmpdir(), 'omc-smoke-'));
let online = false;
const server = createServer((request, response) => {
  if (!online) return request.socket.destroy();
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end('<title>本地重连成功</title>');
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const client = spawn(
  executable,
  [
    '--user-data-dir=' + profile,
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
  ],
  {
    env: { ...process.env, OMC_DESKTOP_URL: origin },
    stdio: ['ignore', 'ignore', 'pipe'],
  },
);
let log = '';
client.stderr.on('data', (chunk) => {
  log += chunk;
});
const exited = once(client, 'exit');

async function waitForPage(predicate) {
  for (let i = 0; i < 150; i++) {
    assert.equal(client.exitCode, null, '客户端意外退出');
    const port = log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1];
    if (port) {
      const response = await fetch('http://127.0.0.1:' + port + '/json/list');
      const page = (await response.json()).find((item) => item.type === 'page' && predicate(item));
      if (page) return page;
    }
    await delay(200);
  }
  throw new Error('等待客户端页面超时：' + log.slice(-1000));
}

async function evaluate(page, expression) {
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  try {
    const signal = AbortSignal.timeout(10000);
    await once(socket, 'open', { signal });
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } }));
    const [event] = await once(socket, 'message', { signal });
    const reply = JSON.parse(event.data);
    assert.equal(reply.id, 1);
    assert.ok(!reply.result.exceptionDetails, '执行页面检查失败');
    return reply.result.result.value;
  } finally {
    socket.close();
  }
}

try {
  const offline = await waitForPage(
    (page) =>
      page.url.startsWith('file:') &&
      page.url.includes('/offline.html?code=') &&
      page.title.includes('连接中断'),
  );
  console.log('已显示离线页');
  online = true;
  assert.equal(
    await evaluate(
      offline,
      "document.querySelector('#retry-btn').click(); window.omcDesktop.platform",
    ),
    process.platform,
  );
  const ready = await waitForPage(
    (page) => page.url === origin + '/' && page.title === '本地重连成功',
  );
  assert.equal(
    await evaluate(ready, 'window.omcDesktop.isDesktop && typeof window.require === "undefined"'),
    true,
  );
  console.log('点击重连成功，预加载桥接和页面隔离正常');
} finally {
  if (client.exitCode === null) client.kill();
  await exited;
  server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
