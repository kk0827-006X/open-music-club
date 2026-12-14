import { musicOutfit } from './outfit.js';

self.onmessage = ({ data }) => {
  try {
    self.postMessage(
      musicOutfit(data.pcm, data.sampleRate, Math.floor(Math.random() * 0xffffffff)),
    );
  } catch {
    self.postMessage(null);
  }
};
