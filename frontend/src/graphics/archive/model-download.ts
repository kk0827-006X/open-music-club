import { cachedModel, matchesVersion, modelBytes, saveModel } from './model-cache';
import { assetUrl } from '../../rhine/asset-url';

export type ModelFailure = 'missing' | 'invalid' | 'network' | 'downloadTimeout';
export class ModelError extends Error {
  constructor(readonly reason: ModelFailure) {
    super(reason);
  }
}

// GLB 2.0 的文件头记录解压后的完整长度，不能拿压缩传输的 Content-Length 比较。
export async function readArchiveModel(response: Response, progress?: (bytes: number) => void) {
  if (!response.ok) throw new ModelError(response.status === 404 ? 'missing' : 'network');
  let data: ArrayBuffer;
  if (response.body && progress) {
    // 按解码后的字节计数，避免压缩响应的 Content-Length 造成进度失真。
    const bytes = new Uint8Array(modelBytes);
    const reader = response.body.getReader();
    let offset = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value.length) continue;
      if (offset + value.length > modelBytes) {
        void reader.cancel().catch(() => undefined);
        throw new ModelError('invalid');
      }
      bytes.set(value, offset);
      offset += value.length;
      progress(offset);
    }
    if (offset !== modelBytes) throw new ModelError('invalid');
    data = bytes.buffer;
  } else data = await response.arrayBuffer();
  const header = new DataView(data);
  if (
    data.byteLength < 20 ||
    header.getUint32(0, true) !== 0x46546c67 ||
    header.getUint32(4, true) !== 2 ||
    header.getUint32(8, true) !== data.byteLength ||
    header.getUint32(16, true) !== 0x4e4f534a ||
    header.getUint32(12, true) > data.byteLength - 20
  )
    throw new ModelError('invalid');
  return data;
}

async function fetchModel(signal: AbortSignal, reload: boolean, update: (bytes: number) => void) {
  const idle = new AbortController();
  const cancel = () => idle.abort();
  signal.addEventListener('abort', cancel, { once: true });
  let timer: ReturnType<typeof setTimeout>;
  const progress = (bytes: number) => {
    clearTimeout(timer);
    timer = setTimeout(cancel, 15000);
    update(bytes);
  };
  progress(0);
  try {
    const response = await window.fetch(assetUrl('assets/archive-cassette.glb'), {
      signal: idle.signal,
      mode: 'same-origin',
      cache: reload ? 'reload' : 'default',
    });
    const data = await readArchiveModel(response, progress);
    if (idle.signal.aborted) throw new ModelError('downloadTimeout');
    return data;
  } catch (error) {
    if (error instanceof ModelError) throw error;
    throw new ModelError(idle.signal.aborted ? 'downloadTimeout' : 'network');
  } finally {
    clearTimeout(timer!);
    signal.removeEventListener('abort', cancel);
  }
}

async function load(signal: AbortSignal, retry: boolean, update: (bytes: number) => void) {
  const cached = retry ? undefined : await cachedModel();
  if (cached) return cached;
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw new ModelError('downloadTimeout');
    try {
      const data = await fetchModel(signal, retry || attempt > 0, update);
      if (window.crypto?.subtle) {
        if (!(await matchesVersion(data))) throw new ModelError('invalid');
        saveModel(data);
      }
      return data;
    } catch (error) {
      if (
        attempt ||
        signal.aborted ||
        !(error instanceof ModelError) ||
        !['network', 'downloadTimeout'].includes(error.reason)
      )
        throw error;
    }
  }
}

function download(retry: boolean) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  let received = 0;
  let listener: ((bytes: number) => void) | undefined;
  const result = load(controller.signal, retry, (bytes) => {
    if (controller.signal.aborted) return;
    if (
      bytes &&
      bytes < modelBytes &&
      Math.floor((bytes * 100) / modelBytes) === Math.floor((received * 100) / modelBytes)
    )
      return;
    received = bytes;
    listener?.(bytes);
  }).finally(() => clearTimeout(timer));
  return {
    result,
    controller,
    subscribe(callback?: typeof listener) {
      listener = callback;
      listener?.(received);
    },
  };
}

// 欢迎动画和档案墙交接同一份请求。接手后只由场景宿主负责取消，不长期保留模型字节。
let pending: ReturnType<typeof download> | undefined;
export function preloadArchiveModel() {
  if (!window.fetch || pending) return;
  pending = download(false);
  // 下载可能在工作区挂载之前失败，原始结果留给宿主分类处理。
  void pending.result.catch(() => undefined);
}

export function cancelPreload() {
  pending?.controller.abort();
  pending = undefined;
}

export async function takeArchiveModel(
  signal: AbortSignal,
  retry = false,
  progress?: (bytes: number) => void,
) {
  const request = pending ?? download(retry);
  pending = undefined;
  request.subscribe(progress);
  const abort = () => request.controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await request.result;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
