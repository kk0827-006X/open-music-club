export const DANMAKU_RECORD_SECONDS = 60;
export const DANMAKU_RECORD_SAMPLE_RATE = 48_000;

export function encodeDanmakuWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  if (
    !Number.isInteger(sampleRate) ||
    sampleRate < 8_000 ||
    sampleRate > DANMAKU_RECORD_SAMPLE_RATE
  )
    throw new RangeError('不支持录音采样率');
  const frames = Math.min(samples.length, sampleRate * DANMAKU_RECORD_SECONDS);
  if (!frames) throw new RangeError('没有录到声音');

  const bytes = frames * 2;
  const audio = new ArrayBuffer(44 + bytes);
  const view = new DataView(audio);
  const tag = (offset: number, name: string) => {
    for (let index = 0; index < name.length; index += 1)
      view.setUint8(offset + index, name.charCodeAt(index));
  };

  tag(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, bytes, true);

  for (let index = 0; index < frames; index += 1) {
    const value = Number.isFinite(samples[index]) ? samples[index] : 0;
    const sample = Math.max(-1, Math.min(1, value));
    view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return audio;
}
