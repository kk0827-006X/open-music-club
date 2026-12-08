const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { it } = require('node:test');
const { runInNewContext } = require('node:vm');
const { withReactHarness } = require('./helpers/reactHarness');

const feature = (file) => import(`../frontend/src/features/player/danmaku/${file}.ts`);

it('录音编码为可校验的单声道 PCM16 WAV，采样数据和 RIFF 长度相符', async () => {
  const { encodeDanmakuWav } = await feature('wav');
  const binary = encodeDanmakuWav(Float32Array.of(-2, -0.5, 0, 0.5, 2, NaN), 48000);
  const buffer = Buffer.from(binary);
  assert.equal(buffer.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buffer.readUInt32LE(4), buffer.length - 8);
  assert.equal(buffer.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(buffer.readUInt16LE(20), 1);
  assert.equal(buffer.readUInt16LE(22), 1);
  assert.equal(buffer.readUInt32LE(24), 48000);
  assert.equal(buffer.readUInt32LE(28), 96000);
  assert.equal(buffer.readUInt16LE(32), 2);
  assert.equal(buffer.readUInt16LE(34), 16);
  assert.equal(buffer.toString('ascii', 36, 40), 'data');
  assert.equal(buffer.readUInt32LE(40), 12);
  assert.deepEqual(
    [44, 46, 48, 50, 52, 54].map((offset) => buffer.readInt16LE(offset)),
    [-32768, -16384, 0, 16384, 32767, 0],
  );
});

it('WAV 最长保留 60 秒，空录音和不支持的采样率直接失败', async () => {
  const { encodeDanmakuWav } = await feature('wav');
  assert.throws(() => encodeDanmakuWav(new Float32Array(0), 48000), RangeError);
  assert.throws(() => encodeDanmakuWav(Float32Array.of(0), 96000), RangeError);
  const samples = new Float32Array(48000 * 60 + 17);
  const buffer = Buffer.from(encodeDanmakuWav(samples, 48000));
  assert.equal(buffer.readUInt32LE(40), 48000 * 60 * 2);
  assert.ok(buffer.length < 8 * 1024 * 1024);
});

it('录音采样达到上限即停止，麦克风数据只发给页面而不送入音频输出', () => {
  let Recorder;
  const messages = [];
  class AudioWorkletProcessor {
    port = { postMessage: (data) => messages.push(data) };
  }
  runInNewContext(
    readFileSync(resolve(__dirname, '../frontend/public/danmaku-recorder-worklet.js'), 'utf8'),
    {
      Float32Array,
      AudioWorkletProcessor,
      registerProcessor(name, processor) {
        assert.equal(name, 'danmaku-recorder');
        Recorder = processor;
      },
      sampleRate: 48000,
    },
  );
  const recorder = new Recorder({ processorOptions: { maxFrames: 3 } });
  const output = new Float32Array(4);
  assert.equal(recorder.process([[Float32Array.of(0.5, 0)]], [[output]]), true);
  assert.equal(recorder.process([[Float32Array.of(-0.5, -1)]], [[output]]), false);
  assert.deepEqual([...messages[0]], [0.5, 0, -0.5]);
  assert.deepEqual([...output], [0, 0, 0, 0]);
  recorder.port.onmessage({ data: 'finish' });
  assert.equal(messages.length, 1);
});

function prepareRecorder(harness, getStream) {
  const sessions = [];
  const track = new harness.window.EventTarget();
  let stopped = 0;
  track.stop = () => {
    stopped += 1;
  };
  const stream = { getTracks: () => [track] };
  Object.defineProperty(harness.window.navigator, 'mediaDevices', {
    value: { getUserMedia: async () => (getStream ? getStream(stream) : stream) },
  });
  Object.defineProperty(harness.window, 'isSecureContext', { value: true });
  harness.window.AudioContext = class {
    sampleRate = 48000;
    audioWorklet = {
      addModule: async (url) => {
        this.workletUrl = url;
      },
    };
    source = {
      connect() {},
      disconnect: () => {
        this.sourceDisconnected = true;
      },
    };

    constructor() {
      sessions.push(this);
    }

    createMediaStreamSource() {
      return this.source;
    }
    async resume() {}
    async close() {
      this.closed = true;
    }
  };
  harness.window.AudioWorkletNode = class {
    port = {
      postMessage: (command) => {
        this.finished = command;
      },
      close: () => {
        this.portClosed = true;
      },
    };

    constructor(context, name, options) {
      context.node = this;
      this.name = name;
      this.options = options;
    }

    connect() {}
    disconnect() {
      this.disconnected = true;
    }
  };
  return { sessions, countStopped: () => stopped };
}

async function mountRecorder(harness) {
  const { useDanmakuRecorder } = await feature('useDanmakuRecorder');
  let recorder;
  function Probe() {
    recorder = useDanmakuRecorder();
    return null;
  }
  await harness.render(harness.React.createElement(Probe));
  return () => recorder;
}

it('首次渲染不申请录音，手动开始与停止后得到文件并释放所有资源', async () => {
  await withReactHarness(async (harness) => {
    const { sessions, countStopped } = prepareRecorder(harness);
    const recorder = await mountRecorder(harness);
    assert.equal(sessions.length, 0);
    await harness.React.act(async () => recorder().start());
    const [context] = sessions;
    assert.equal(recorder().recording, true);
    assert.equal(context.workletUrl, '/danmaku-recorder-worklet.js');
    assert.equal(context.node.options.processorOptions.maxFrames, 48000 * 60);
    await harness.React.act(async () => recorder().stop());
    assert.equal(recorder().recording, false);
    assert.equal(recorder().pending, true);
    assert.equal(context.node.finished, 'finish');
    assert.equal(countStopped(), 1);
    const { port } = context.node;
    await harness.React.act(async () => port.onmessage({ data: Float32Array.of(0.2, -0.3) }));
    assert.equal(recorder().pending, false);
    assert.equal(recorder().file.name, '录音.wav');
    assert.equal(recorder().file.type, 'audio/wav');
    assert.equal(recorder().file.size, 48);
    assert.equal(context.closed, true);
    assert.equal(context.sourceDisconnected, true);
    assert.equal(context.node.disconnected, true);
    assert.equal(context.node.portClosed, true);
    await harness.React.act(async () => recorder().clear());
    assert.equal(recorder().file, null);
    assert.equal(countStopped(), 1);
  });
});

it('组件卸载时关闭录音上下文，并释放卸载之后才获准的麦克风流', async () => {
  await withReactHarness(async (harness) => {
    let grant;
    const { sessions, countStopped } = prepareRecorder(
      harness,
      (stream) =>
        new Promise((resolve) => {
          grant = () => resolve(stream);
        }),
    );
    const recorder = await mountRecorder(harness);
    let starting;
    await harness.React.act(async () => {
      starting = recorder().start();
    });
    assert.equal(recorder().pending, true);
    await harness.unmount();
    assert.equal(sessions[0].closed, true);
    grant();
    await starting;
    assert.equal(countStopped(), 1);
    assert.equal(sessions[0].node, undefined);
  });
});
