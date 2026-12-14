import { fingerprintMono, chromaFrames } from './fingerprint.ts';

export type FingerprintQuery = { hashes: number[]; chroma: ReturnType<typeof chromaFrames> };

self.onmessage = ({ data }: MessageEvent<Float32Array>) => {
  const hashes = fingerprintMono(data).flatMap(({ h, t }) => [h, t]);
  const chroma = chromaFrames(data);
  self.postMessage({ hashes, chroma } satisfies FingerprintQuery);
};
