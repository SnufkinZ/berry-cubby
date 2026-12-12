import { format } from '../colour.ts';
import type { ExteriorKeyframe, RGB, ShaderPack } from '../types';
import { windowSkyAt } from '../windowLightSky.ts';

const exterior: ExteriorKeyframe[] = [
  { hour: 0, sky: '#30365A', strength: 0 },
  { hour: 5, sky: '#756D90', sun: '#FFB789', strength: 0 },
  { hour: 6, sky: '#DAA599', sun: '#FFCF96', strength: 0.48 },
  { hour: 9, sky: '#A6CCE0', sun: '#FFE3AE', strength: 0.75 },
  { hour: 12, sky: '#AED5E9', sun: '#FFF2D5', strength: 0.86 },
  { hour: 15, sky: '#B7CED8', sun: '#FFE4BA', strength: 0.77 },
  { hour: 18, sky: '#E9AD8F', sun: '#FFB77B', strength: 0.57 },
  { hour: 19, sky: '#AC849B', sun: '#EE956E', strength: 0 },
  { hour: 19.5, sky: '#64739E', strength: 0 },
  { hour: 22, sky: '#383D64', strength: 0 },
];

/** Retain the room's established ambient colours. Both palettes see one sun. */
function indoor(hour: number, sky: RGB): ShaderPack['sky'][number] {
  const { sun, sunlight: [r, g, b], daylight } = windowSkyAt({ exterior }, hour);
  return { hour, sky, sun, sunlight: format([255 * r, 255 * g, 255 * b]), daylight };
}

export const WARM_CABIN_SHADER: ShaderPack = {
  id: 'warm-cabin',
  name: 'packs.warm_cabin',
  version: 2,
  sampling: 'continuous',
  normals: 'smooth',
  softAir: true,
  reach: 7,
  lightLimits: { reach: 96, strength: 1.5 },
  ambient: 0.88,
  occlusion: 0.42,
  shadow: { strength: 0.83, softness: 0.12 },
  specular: { glossy: { strength: 0.38, tightness: 32 }, metal: { strength: 1.45, tightness: 18 } },
  water: { mix: 0.54, fade: 0.1, ripple: 0.48 },
  windowLight: { strength: 0.76, length: 46, softness: 1.15, scatter: 0.68, pool: 0.42, spill: 0.18 },
  exterior,
  viewerHalo: { strength: 0.28, radius: 7, window: 1, lamp: 1, pool: 0.28 },
  pageWindow: { enabled: false, strength: 0.78, leaves: false, leafShade: 0.74 },
  bloom: 0.48,
  haze: { far: 0.28, mid: 0, near: 0 },
  skyFloor: '#687A9E',
  sky: [
    indoor(0, '#30365A'), indoor(6, '#AA929F'), indoor(12, '#B5CCD9'),
    indoor(18, '#A59BAF'), indoor(22, '#383D64'),
  ],
  grade: { shoulder: 0.72 },
};
