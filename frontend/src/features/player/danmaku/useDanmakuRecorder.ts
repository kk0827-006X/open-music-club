import { useCallback, useEffect, useRef, useState } from 'react';
import { DANMAKU_RECORD_SAMPLE_RATE, DANMAKU_RECORD_SECONDS, encodeDanmakuWav } from './wav.ts';

type Capture = {
  context: AudioContext;
  stream?: MediaStream;
  source?: MediaStreamAudioSourceNode;
  node?: AudioWorkletNode;
  mediaEnded?: () => void;
  timeout?: number;
  finishing?: boolean;
};

function stopMicrophone(capture: Capture) {
  for (const track of capture.stream?.getTracks() ?? []) {
    if (capture.mediaEnded) track.removeEventListener('ended', capture.mediaEnded);
    track.stop();
  }
  capture.stream = undefined;
}

function disposeCapture(capture: Capture) {
  window.clearTimeout(capture.timeout);
  stopMicrophone(capture);
  if (capture.node) {
    capture.node.port.onmessage = null;
    capture.node.onprocessorerror = null;
    capture.node.port.close();
    capture.node.disconnect();
  }
  capture.source?.disconnect();
  if (capture.context.state !== 'closed') void capture.context.close().catch(() => undefined);
}

export function useDanmakuRecorder() {
  const current = useRef<Capture | null>(null);
  const [recording, setRecording] = useState(false);
  const [pending, setPending] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');

  const release = useCallback(() => {
    const capture = current.current;
    if (!capture) return;
    current.current = null;
    disposeCapture(capture);
  }, []);

  useEffect(() => release, [release]);

  const clear = useCallback(() => {
    release();
    setRecording(false);
    setPending(false);
    setFile(null);
    setError('');
  }, [release]);

  const finish = useCallback(
    (capture: Capture, samples?: Float32Array) => {
      if (current.current !== capture) return;
      release();
      setRecording(false);
      setPending(false);
      try {
        if (!samples) throw new Error();
        const buffer = encodeDanmakuWav(samples, capture.context.sampleRate);
        setFile(new File([buffer], '录音.wav', { type: 'audio/wav' }));
      } catch {
        setError('未能保存录音，请重试或选择 WAV 文件。');
      }
    },
    [release],
  );

  const stop = useCallback(() => {
    const capture = current.current;
    if (!capture?.node || capture.finishing) return;
    capture.finishing = true;
    window.clearTimeout(capture.timeout);
    setRecording(false);
    setPending(true);
    try {
      capture.node.port.postMessage('finish');
      stopMicrophone(capture);
      capture.timeout = window.setTimeout(() => finish(capture), 1_000);
    } catch {
      finish(capture);
    }
  }, [finish]);

  const start = useCallback(async () => {
    if (current.current) return;
    setError('');
    if (
      !window.isSecureContext ||
      !navigator.mediaDevices?.getUserMedia ||
      !window.AudioContext ||
      !window.AudioWorkletNode
    ) {
      setError('当前环境不支持网页录音，请选择 WAV 文件。');
      return;
    }

    let capture: Capture | undefined;
    try {
      const context = new window.AudioContext({ sampleRate: DANMAKU_RECORD_SAMPLE_RATE });
      const session: Capture = { context };
      current.current = capture = session;
      setFile(null);
      setPending(true);
      if (!context.audioWorklet || context.sampleRate > DANMAKU_RECORD_SAMPLE_RATE)
        throw new Error('不支持录音处理');
      const input = navigator.mediaDevices
        .getUserMedia({ audio: { channelCount: 1 } })
        .then((stream) => {
          if (current.current !== session) {
            for (const track of stream.getTracks()) track.stop();
            return;
          }
          session.stream = stream;
        });
      // 在用户点击的调用栈中启动上下文，避免权限弹窗结束后失去用户手势。
      await Promise.all([
        input,
        context.resume(),
        context.audioWorklet.addModule('/danmaku-recorder-worklet.js'),
      ]);
      if (!session.stream || current.current !== session) return;
      session.source = context.createMediaStreamSource(session.stream);
      const node = new window.AudioWorkletNode(context, 'danmaku-recorder', {
        channelCount: 1,
        channelCountMode: 'explicit',
        numberOfInputs: 1,
        numberOfOutputs: 1,
        processorOptions: { maxFrames: context.sampleRate * DANMAKU_RECORD_SECONDS },
      });
      session.node = node;
      node.port.onmessage = ({ data }) =>
        finish(session, data instanceof Float32Array ? data : undefined);
      node.onprocessorerror = () => finish(session);
      session.mediaEnded = stop;
      for (const track of session.stream.getTracks()) track.addEventListener('ended', stop);
      session.source.connect(node);
      node.connect(context.destination);
      session.timeout = window.setTimeout(stop, DANMAKU_RECORD_SECONDS * 1000);
      setRecording(true);
      setPending(false);
    } catch (reason) {
      if (capture && current.current !== capture) return;
      release();
      setPending(false);
      const denied = reason instanceof DOMException && reason.name === 'NotAllowedError';
      setError(
        denied
          ? '未获得麦克风权限，请调整权限或选择 WAV 文件。'
          : '无法启动录音，请重试或选择 WAV 文件。',
      );
    }
  }, [finish, release, stop]);

  return { recording, pending, file, error, start, stop, clear };
}
