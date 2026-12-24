/**
 * What lies between two pictures of the same place, as a layer of its own: laid over `under` it
 * gives `full` again. A thing itself is taken whole; its shadow and its glow, as thinly as
 * they can be, so that what is under them shows through when the two come apart.
 */
import { FilterMode, MipmapMode, Skia, TileMode, type SkCanvas, type SkImage } from '@shopify/react-native-skia';

import type { Rect } from './painter';

const effect = Skia.RuntimeEffect.Make(`
uniform shader full;
uniform shader under;
uniform shader mask;
uniform float only;
half4 main(float2 p) {
  half3 f = full.eval(p).rgb, u = under.eval(p).rgb;
  bool masked = mask.eval(p).a > 0.5;
  if (only > 0.5 && !masked) return half4(0.0);
  if (only < 0.5 && masked) return half4(f, 1.0);
  half3 darker = 1.0 - f / max(u, half3(0.004)), lighter = (f - u) / max(1.0 - u, half3(0.004));
  half3 need = max(darker, lighter);
  half a = clamp(max(need.r, max(need.g, need.b)), 0.0, 1.0);
  // Less than a step of colour is no difference.
  if (a < 0.006) return half4(0.0);
  return half4(clamp(f - u * (1.0 - a), 0.0, a), a);
}`);

interface Placed { image: SkImage; at: Rect }

/**
 * Draws the layer for `at` with its corner at the canvas's own, `px` pixels a block. The mask says
 * where the things themselves are, or with `only`, where there is anything of this layer at all.
 */
export function drawVeil(canvas: SkCanvas, at: Rect, px: number, full: Placed, under: Placed, mask: Placed, only: boolean): boolean {
  'worklet';
  if (!effect) return false;
  const from = ({ image, at: from }: Placed) => {
    const scale = (from.w * px) / image.width();
    const m = Skia.Matrix().translate((from.x - at.x) * px, (from.y - at.y) * px).scale(scale, scale);
    return image.makeShaderOptions(TileMode.Decal, TileMode.Decal, FilterMode.Nearest, MipmapMode.None, m);
  };
  const shader = effect.makeShaderWithChildren([only ? 1 : 0], [from(full), from(under), from(mask)]), paint = Skia.Paint();
  paint.setShader(shader);
  canvas.drawRect(Skia.XYWHRect(0, 0, at.w * px, at.h * px), paint);
  return true;
}
