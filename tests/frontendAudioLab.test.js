const { it } = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../frontend/src/features/player/lab/signal.ts');
const sources = () => import('../frontend/src/features/player/lab/source.ts');
const profile = () => import('../frontend/src/features/player/lab/profile.ts');

it('电平、动态范围和频率定位使用实际样本，静音不生成节拍', async () => {
  const { measure, dynamicRange, spectrumRows, tempo } = await load();
  const { level, peak } = measure(Float32Array.from([1, -1, 0, 0]));
  assert.ok(Math.abs(level + 3.0103) < 0.001);
  assert.equal(peak, 0);
  assert.equal(dynamicRange([-70, -20]), null);
  assert.equal(dynamicRange(Array.from({ length: 101 }, (_, i) => -55 + i / 2)), 42.5);
  const bins = new Float32Array(1024).fill(-Infinity);
  bins[40] = -30;
  const rows = new Float32Array(128);
  spectrumRows(bins, 48000, rows);
  const strongest = rows.indexOf(Math.max(...rows));
  assert.ok(strongest >= 70 && strongest <= 75);
  const steady = Array.from({ length: 200 }, (_, i) => ({ time: i / 25, energy: 0.05 }));
  assert.equal(tempo(steady), null);
  assert.equal(tempo(steady.map((f) => ({ ...f, energy: 0 }))), null);
});

it('连续采样的低频脉冲能估算 120 BPM，静音能清空估算', async () => {
  const { liveMeter } = await load();
  const meter = liveMeter(),
    pcm = new Float32Array(2048).fill(0.2);
  const bins = new Float32Array(1024).fill(-Infinity);
  let last;
  for (let k = 0; k < 240; k++) {
    bins[4] = k % 15 === 4 ? -22 : -90;
    last = meter.sample(k / 30, pcm, bins, 48000) ?? last;
  }
  assert.equal(last.bpm, 120);
  assert.equal(last.range, 0);
  pcm.fill(0);
  bins.fill(-Infinity);
  for (let k = 240; k < 540; k++) last = meter.sample(k / 30, pcm, bins, 48000) ?? last;
  assert.equal(last.bpm, null);
  assert.equal(meter.rows.some(Boolean), false);
});

it('声纹档案识别两段不同节拍并计算对数、Mel、MFCC 和真实波形', async () => {
  const { analyze, sampleRate } = await profile();
  const samples = Float32Array.from({ length: sampleRate * 30 }, (_, i) => {
    const t = i / sampleRate;
    return t % (t < 15 ? 0.5 : 0.75) < 0.09 ? 0.6 * Math.sin(2 * Math.PI * 110 * t) : 0;
  });
  const result = analyze(samples);
  assert.deepEqual(result.segments, [120, 80]);
  assert.ok(Math.abs(result.peak + 4.44) < 0.02);
  assert.ok(Math.min(...result.wave) < -0.59);
  assert.ok(Math.max(...result.wave) > 0.59);
  for (const [key, size] of [
    ['spectrum', 128],
    ['mel', 40],
    ['mfcc', 13],
  ]) {
    const map = result.maps[key];
    assert.equal(map.length, 480);
    assert.equal(map[0].length, size);
    assert.ok(map.every((column) => column.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)));
    assert.ok(map.some((col) => col.some((v) => v > 0.5)));
  }
});

it('限制分析窗口，极短音频及静音不产生虚假结果', async () => {
  const { analyze, sampleRate } = await profile();
  const result = analyze(new Float32Array(sampleRate * 121));
  assert.equal(result.seconds, 120);
  assert.equal(result.segments.length, 8);
  assert.equal(result.range, null);
  assert.equal(result.bpm, null);
  assert.equal(result.maps.spectrum[0].some(Boolean), false);
  assert.equal(analyze(new Float32Array(3)).maps.mel.length, 1);
  assert.throws(() => analyze(new Float32Array()));
});

it('本地只读当前歌曲同源流，网易云仅允许无凭据的 HTTPS 音乐源', async () => {
  const { audioRequest } = await sources();
  const origin = 'https://club.example';
  const local = { source: 'local', sourceId: '7' };
  const net = { source: 'netease', sourceId: '7' };
  const path = '/api/local/music/7/stream';
  assert.equal(audioRequest(local, path, origin).credentials, 'same-origin');
  assert.equal(audioRequest(net, 'https://m7.music.126.net/a.mp3', origin).credentials, 'omit');
  for (const src of [
    path,
    'https://music.126.net.evil.test/a',
    'https://x@music.126.net/a',
    'http://m.music.126.net/a',
    'blob:https://club.example/id',
  ])
    assert.throws(() => audioRequest(net, src, origin));
  for (const src of [
    '/api/local/music/8/stream',
    'https://other.test' + path,
    '/api/me/profile',
    path + '?file=7',
  ])
    assert.throws(() => audioRequest(local, src, origin));
});

it('忽略不完整或过大响应，撤销时取消流，不向外部请求异常曲目', async () => {
  const { readAudio, generateProfile } = await sources();
  const signal = new AbortController().signal;
  assert.equal((await readAudio(new Response('abc'), signal)).byteLength, 3);
  await assert.rejects(readAudio(new Response('abc', { status: 206 }), signal), /完整音频/);
  await assert.rejects(
    readAudio(new Response('abc', { headers: { 'Content-Length': 40000000 } }), signal),
    /32 MB/,
  );
  let cancelled = false;
  const chunk = new Uint8Array(1024 * 1024);
  await assert.rejects(
    readAudio(
      new Response(
        new ReadableStream({
          pull(c) {
            c.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          },
        }),
      ),
      signal,
    ),
    /32 MB/,
  );
  assert.equal(cancelled, true);
  await assert.rejects(readAudio(new Response('abc'), AbortSignal.abort()), { name: 'AbortError' });
  await assert.rejects(generateProfile({}, '', NaN, signal), /时长/);
  await assert.rejects(generateProfile({}, '', 601, signal), /10 分钟/);
});
