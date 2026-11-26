import type { ShaderPack } from '../types';

export const WARM_CABIN_SHADER: ShaderPack = {
  id: 'warm-cabin',
  name: 'packs.warm_cabin',
  version: 1,
  sampling: 'continuous',
  normals: 'smooth',
  softAir: true,
  reach: 7,
  ambient: 0.88,
  occlusion: 0.42,
  shadow: { strength: 0.83, softness: 0.12 },
  specular: { glossy: { strength: 0.38, tightness: 32 }, metal: { strength: 1.45, tightness: 18 } },
  water: { mix: 0.54, fade: 0.1, ripple: 0.48 },
  shafts: 0.64,
  bloom: 0.48,
  haze: { far: 0.28, mid: 0, near: 0 },
  skyFloor: '#687A9E',
  sky: [
    { hour: 0, sun: [0.4, -0.8, 0.28], sky: '#30365A', sunlight: '#9AAFE3', daylight: 0.035 },
    { hour: 6, sun: [0.72, -0.7, 0.32], sky: '#AA929F', sunlight: '#FFD59D', daylight: 0.48 },
    { hour: 12, sun: [0.1, -0.8, 0.9], sky: '#B5CCD9', sunlight: '#FFF2D5', daylight: 0.86 },
    { hour: 18, sun: [-0.77, -0.64, 0.24], sky: '#A59BAF', sunlight: '#FFBC85', daylight: 0.57 },
    { hour: 22, sun: [0.22, -0.88, 0.3], sky: '#383D64', sunlight: '#A5B1DB', daylight: 0.06 },
  ],
  grade: { shoulder: 0.72 },
};
