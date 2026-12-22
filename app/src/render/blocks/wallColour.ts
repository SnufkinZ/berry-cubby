/** The lit colour of a block page's bare wall: what shows until the page itself is drawn, so opening one never flashes white. */
import { useContext, useMemo, useSyncExternalStore } from 'react';

import { art1, rect } from '../../blocks/build';
import { bareLight, tinted } from '../../blocks/centreLight';
import { format } from '../../blocks/colour';
import { WARM_CABIN_SHADER } from '../../blocks/packs/warmCabinShader';
import { makeShaderBuilder, skyAt } from '../../blocks/shaderBuffers';
import { skyClock } from '../../blocks/skyClock';
import type { ShaderPack, StylePack } from '../../blocks/types';
import { PageSettings } from './pageSettings';

const SAMPLE = 48;
const bare = new WeakMap<StylePack, string>();

/** The wall's material without light, its pattern averaged. */
function material(pack: StylePack): string {
  let colour = bare.get(pack);
  if (!colour) {
    const wall = { id: 'wall', hash: pack.page.backdrop, art: art1(rect(SAMPLE, SAMPLE, pack.page.backdrop)), x: 0, y: 0 };
    const { tiles } = makeShaderBuilder(pack).build([wall], SAMPLE, SAMPLE, { at: 0, phase: 0, ripple: 0, frames: {} });
    const sum = [0, 0, 0];
    for (const { buffers: [albedo] } of tiles) for (let k = 0; k < albedo.length; k++) if (k % 4 < 3) sum[k % 4] += albedo[k];
    colour = format([sum[0] / SAMPLE ** 2, sum[1] / SAMPLE ** 2, sum[2] / SAMPLE ** 2]);
    bare.set(pack, colour);
  }
  return colour;
}

export function wallColour(pack: StylePack, hour: number, shaderPack: ShaderPack = WARM_CABIN_SHADER, shader = true): string {
  if (!shader) return material(pack);
  const sky = skyAt(shaderPack, hour);
  const lit = tinted(material(pack), bareLight(sky, shaderPack), 1, shaderPack.grade.shoulder);
  // The wall is on the far plane, so the shader hazes it toward the sky (lightEffect.ts `atmosphere`).
  const { far } = shaderPack.haze;
  return format([1, 3, 5].map((at, i) =>
    parseInt(lit.slice(at, at + 2), 16) * (1 - far) + 255 * Math.min(1, sky.sky[i] * (0.65 + 0.4 * sky.daylight)) * far) as [number, number, number]);
}

export function useWallColour(): string {
  const { pack, hour, shader, shaderPack } = useContext(PageSettings);
  const local = useSyncExternalStore(skyClock.subscribe, skyClock.read, skyClock.read);
  return useMemo(() => wallColour(pack, hour ?? local, shaderPack, shader), [pack, hour, local, shaderPack, shader]);
}
