class DanmakuRecorder extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    const maxFrames = Math.max(1, Math.min(sampleRate * 60, processorOptions.maxFrames));
    this.samples = new Float32Array(maxFrames);
    this.frames = 0;
    this.finished = false;
    this.port.onmessage = ({ data }) => {
      if (data === 'finish') this.finish();
    };
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    const samples = this.samples.subarray(0, this.frames);
    this.port.postMessage(samples, [samples.buffer]);
  }

  process(inputs) {
    if (this.finished) return false;
    // 节点输出保持静音，避免把原声送回扬声器。
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    const count = Math.min(channel.length, this.samples.length - this.frames);
    this.samples.set(channel.subarray(0, count), this.frames);
    this.frames += count;
    if (this.frames >= this.samples.length) this.finish();
    return !this.finished;
  }
}

registerProcessor('danmaku-recorder', DanmakuRecorder);
