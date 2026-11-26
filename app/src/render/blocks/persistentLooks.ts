import { plateLook, revealSampler, type RevealLook, type TextBox } from '../../blocks/hit';
import { TILE, type Playback } from '../../blocks/playback';
import type { StylePack } from '../../blocks/types';
import { backgroundsOf } from './backgroundsOf';
import { animatedLighting, type LightingFrame } from './shaderPicture';

export type Background = LightingFrame[] | Playback;
export interface CoverGroup { indices: number[]; masks: number[][] }

function fallbackColours(pb: Playback, rect: { x: number; y: number; w: number; h: number }, hidden: Set<number>, step: number) {
  const colours = new Set<string>();
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (hidden.has(y * pb.w + x)) continue;
      const tile = pb.tiles[Math.floor(y / TILE) * Math.ceil(pb.w / TILE) + Math.floor(x / TILE)];
      const data = pb.data.get(tile.keys[step] ?? tile.keys[0])!;
      const i = 4 * ((y - tile.ty) * tile.w + x - tile.tx);
      if (data.bytes[i + 3]) {
        const rgb = (data.bytes[i] << 16) | (data.bytes[i + 1] << 8) | data.bytes[i + 2];
        colours.add('#' + rgb.toString(16).padStart(6, '0'));
      }
    }
  }
  return colours;
}

/** One yield per bounded read. Closing the iterator also releases its current picture. */
export function* sampleLook(box: TextBox, masks: Set<number>[], background: Background,
  pack: StylePack, B: number, w: number, h: number, scale: number): Generator<void, RevealLook> {
  const sampler = revealSampler(pack);
  const span = Math.max(1, Math.floor(64 / (B * scale)));
  const left = Math.max(0, box.x, box.clip?.x ?? 0);
  const top = Math.max(0, box.y, box.clip?.y ?? 0);
  const right = Math.min(w, box.x + box.w, box.clip ? box.clip.x + box.clip.w : w);
  const bottom = Math.min(h, box.y + box.h, box.clip ? box.clip.y + box.clip.h : h);
  const steps = Array.isArray(background) ? background.length : background.steps.length;
  let sampled = false;
  for (let step = 0; step < steps; step++) {
    const frame = Array.isArray(background) ? background[step] : undefined;
    if (frame?.regions.some(r => r.x < right && r.x + r.w > left && r.y < bottom && r.y + r.h > top)) break;
    const picture = frame && animatedLighting(frame, 0, null);
    const hidden = masks[step] ?? masks[0];
    try {
      for (let y = top; y < bottom; y += span) {
        for (let x = left; x < right; x += span) {
          const rect = { x, y, w: Math.min(span, right - x), h: Math.min(span, bottom - y) };
          const colours = Array.isArray(background)
            ? backgroundsOf(rect, picture!, B, w, h, hidden, scale, 'raster')
            : fallbackColours(background, rect, hidden, step);
          if (Array.isArray(colours) ? colours.length : colours.size) sampled = true;
          sampler.add(colours);
          if (sampler.look().plate) return plateLook(pack);
          yield;
        }
      }
    } finally {
      if (picture && picture !== frame?.resting) picture.dispose();
    }
    if (sampled && step === steps - 1) return sampler.look();
  }
  return plateLook(pack);
}
