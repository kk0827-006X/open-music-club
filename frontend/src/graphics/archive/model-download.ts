import { assetUrl } from '../../rhine/asset-url';

export type ModelFailure = 'missing' | 'invalid' | 'network' | 'downloadTimeout';
export class ModelError extends Error {
  constructor(readonly reason: ModelFailure) {
    super(reason);
  }
}

// GLB 2.0 的文件头记录解压后的完整长度，不能拿压缩传输的 Content-Length 比较。
export async function readArchiveModel(response: Response) {
  if (!response.ok) throw new ModelError(response.status === 404 ? 'missing' : 'network');
  const data = await response.arrayBuffer();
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

function download(retry: boolean) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const result = window
    .fetch(assetUrl('assets/archive-cassette.glb'), {
      signal: controller.signal,
      mode: 'same-origin',
      cache: retry ? 'reload' : 'default',
    })
    .then(readArchiveModel)
    .catch((error) => {
      if (error instanceof ModelError) throw error;
      throw new ModelError(controller.signal.aborted ? 'downloadTimeout' : 'network');
    })
    .finally(() => clearTimeout(timer));
  return { result, controller };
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

export async function takeArchiveModel(signal: AbortSignal, retry = false) {
  const request = pending ?? download(retry);
  pending = undefined;
  const abort = () => request.controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await request.result;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
