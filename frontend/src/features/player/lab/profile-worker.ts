import { analyze, type Profile } from './profile';

export type ProfileResult = { profile: Profile } | { failed: true };
self.onmessage = ({ data }: MessageEvent<Float32Array>) => {
  try {
    self.postMessage({ profile: analyze(data) } satisfies ProfileResult);
  } catch {
    self.postMessage({ failed: true } satisfies ProfileResult);
  }
};
