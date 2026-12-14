import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { library, RecognitionError, recognize, recordClip } from './recognition.ts';

export function FingerprintPanel({ back }: { back: () => void }) {
  const [songs, setSongs] = useState('正在读取曲库…');
  const [message, setMessage] = useState('选择音频文件，或用麦克风录制一段音乐。');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const job = useRef<AbortController | null>(null);
  const file = useRef<HTMLInputElement>(null);
  useLayoutEffect(
    () => () => {
      job.current?.abort();
      job.current = null;
    },
    [],
  );
  useEffect(() => {
    const controller = new AbortController();
    library(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setSongs(value || '曲库为空');
      })
      .catch(() => {
        if (!controller.signal.aborted) setSongs('曲库暂时无法读取');
      });
    return () => controller.abort();
  }, []);
  function cancel() {
    job.current?.abort();
    job.current = null;
    setBusy(false);
    setMessage('已取消，可重新识别。');
  }
  async function run(input?: File) {
    if (job.current) return;
    const controller = new AbortController();
    job.current = controller;
    setFailed(false);
    setBusy(true);
    let recording = !input;
    try {
      if (!input) setMessage('等待麦克风授权…');
      const clip =
        input ??
        (await recordClip(controller.signal, () => setMessage('正在录音，10 秒后自动识别…')));
      controller.signal.throwIfAborted();
      recording = false;
      setMessage('正在提取特征并匹配歌曲…');
      const result = await recognize(
        clip,
        AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
      );
      if (!controller.signal.aborted) setMessage(result);
    } catch (error) {
      if (controller.signal.aborted) return;
      setFailed(true);
      setMessage(
        error instanceof RecognitionError
          ? error.message
          : recording
            ? '无法录音，请检查麦克风权限或选择文件。'
            : '识别失败，请检查音频格式或网络后重试。',
      );
    } finally {
      if (job.current === controller) {
        job.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <>
      <section className="lab-identify" aria-label="听歌识曲">
        <h3>听歌识曲</h3>
        <p>当前曲库 · {songs}</p>
        <strong role={failed ? 'alert' : 'status'}>{message}</strong>
        <small>
          音频留在本机，仅向本站发送指纹和旋律特征。文件上限 32 MB，分析前 20
          秒。录音前建议暂停播放器。
        </small>
      </section>
      <footer className="lab-footer">
        <button type="button" onClick={back}>
          返回音频实验室
        </button>
        <input
          ref={file}
          hidden
          type="file"
          accept="audio/*"
          aria-label="待识别音频"
          onChange={(event) => {
            const clip = event.target.files?.[0];
            event.target.value = '';
            if (clip) void run(clip);
          }}
        />
        {busy ? (
          <button className="lab-action" type="button" onClick={cancel}>
            取消识别
          </button>
        ) : (
          <div>
            <button type="button" onClick={() => file.current?.click()}>
              选择音频文件
            </button>
            <button type="button" className="lab-action" onClick={() => void run()}>
              录音 10 秒
            </button>
          </div>
        )}
      </footer>
    </>
  );
}
