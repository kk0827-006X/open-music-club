import type { AvatarConfig } from '../model.ts';

export type Result = {
  avatar: Omit<AvatarConfig, 'head'>;
  label: string;
  features: Record<string, number>;
  bpm: number;
  salt: number;
  probabilities: { id: string; name: string; probability: number }[];
  fallback: boolean;
  decisions: {
    key: 'top' | 'bottom' | 'shoes' | 'accessory' | 'hair' | 'theme';
    slot: string;
    value: string;
    why: string;
  }[];
};

export function outfitFromFeatures(
  values: Record<string, number>,
  salt: number,
  bpm?: number,
): Result;
export function musicOutfit(pcm: Float32Array, sampleRate: number, salt: number): Result;
