import {
  AlphaType,
  ColorType,
  FilterMode,
  MipmapMode,
  Skia,
  TileMode,
  processUniforms,
  type SkImage,
  type SkShader,
  type SkPicture,
  type SkRuntimeEffect,
} from '@shopify/react-native-skia';
import { type ShaderScene, type ShaderTile, skyAt } from '../../blocks/shaderBuffers.ts';
import type { ShaderPack } from '../../blocks/types';
import { LIGHT_SHAPES, resolveLight } from '../../blocks/lightSpec.ts';
import { lightingSource, displaySource } from './lightEffect.ts';
import { windowSkyAt } from '../../blocks/windowLightSky.ts';
import { makeDaylightTexture, type DaylightTexture } from './pageDaylightShader.ts';
import { makeViewerHaloTextures } from './viewerHaloTextures.ts';
import { makeWindowFields, type WindowField } from './windowField.ts';

export const lightEffect = Skia.RuntimeEffect.Make(lightingSource);
const display = Skia.RuntimeEffect.Make(displaySource);
export const canLight = !!lightEffect && !!display;

/** One immutable optical cache per pack/time, shared across the page's animation phases. */
export function makeWindowInputs(pack: ShaderPack, hour: number) {
  const sky = windowSkyAt(pack, hour);
  const fields = makeWindowFields(sky, pack.windowLight);
  const daylight = pack.pageWindow.enabled && pack.pageWindow.strength > 0 ? new Map<string, DaylightTexture | undefined>() : undefined;
  const masks = new Map<WindowField, SkShader>();
  const halo = makeViewerHaloTextures(hour, pack);
  return (scene: ShaderScene) => {
    const field = fields(scene);
    let mask = masks.get(field);
    if (!mask) {
      const data = Skia.Data.fromBytes(field.pixels);
      const image = Skia.Image.MakeImage({
        width: field.width, height: field.height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Opaque,
      }, data, field.width * 4);
      data.dispose();
      if (!image) throw new Error('Could not allocate the window-light texture');
      mask = image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None);
      image.dispose();
      masks.set(field, mask);
    }
    let pageDaylight: DaylightTexture | undefined;
    if (daylight) {
      const size = scene.w + 'x' + scene.h;
      if (!daylight.has(size)) daylight.set(size, makeDaylightTexture(scene.w, scene.h, hour, pack));
      pageDaylight = daylight.get(size);
    }
    return { mask, sky, field, pageDaylight, halo: halo?.(scene, field) };
  };
}

type WindowInput = ReturnType<ReturnType<typeof makeWindowInputs>>;


export function makePageTextures() {
  const cache = new Map<ShaderTile, SkImage[]>();
  function images(tile: ShaderTile) {
    let result = cache.get(tile);
    if (!result) {
      result = tile.buffers.map((bytes) => {
        const data = Skia.Data.fromBytes(bytes);
        try {
          const img = Skia.Image.MakeImage(
            { width: tile.w, height: tile.h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul },
            data,
            tile.w * 4,
          );
          if (!img) throw Error('Could not create a block material tile');
          return img;
        } finally {
          data.dispose();
        }
      });
      cache.set(tile, result);
    }
    return result;
  }
  return {
    page(scene: ShaderScene) {
      const rect = Skia.XYWHRect(0, 0, scene.w, scene.h);
      return [0, 1, 3, 2].map((channel) => {
        const recorder = Skia.PictureRecorder(),
          canvas = recorder.beginRecording(rect);
        for (const tile of scene.tiles) {
          canvas.drawImageRectOptions(
            images(tile)[channel],
            Skia.XYWHRect(0, 0, tile.w, tile.h),
            Skia.XYWHRect(tile.x, tile.y, tile.w, tile.h),
            FilterMode.Nearest,
            MipmapMode.None,
            null,
          );
        }
        const pic = recorder.finishRecordingAsPicture();
        try {
          return pic.makeShader(TileMode.Clamp, TileMode.Clamp, FilterMode.Nearest, undefined, rect);
        } finally {
          pic.dispose();
          recorder.dispose();
        }
      });
    },
    keep(tiles: Set<ShaderTile>) {
      for (const [tile, imgs] of cache)
        if (!tiles.has(tile)) {
          imgs.forEach((img) => img.dispose());
          cache.delete(tile);
        }
    },
  };
}

export function uniforms(scene: ShaderScene, pack: ShaderPack, hour: number, B: number) {
  const resolved = scene.lights.slice(0, 4).map(l => resolveLight(l.spec, l.radius, pack));
  const lights = Array.from({ length: 4 }, (_, i) => {
    const l = scene.lights[i];
    return l ? [l.x, l.y, l.z, resolved[i].reach] : [0, 0, 0, 0];
  });
  const colours = lights.map((_, i) => scene.lights[i]?.colour ?? [0, 0, 0]);
  // Her shape for each light (block world §5.9.5): shape, core, falloff, strength;
  // a spot's aim and cone in degrees; an area's box relative to the light, so it moves with it.
  const lightShape = Array.from({ length: 4 }, (_, i) => {
    const r = resolved[i];
    return r ? [LIGHT_SHAPES.indexOf(r.shape), r.core, r.falloff, r.strength] : [0, 0, 2, 0];
  });
  const lightSpot = Array.from({ length: 4 }, (_, i) => {
    const r = resolved[i];
    if (!r) return [0, 1, 0, 0];
    const a = (r.aim * Math.PI) / 180;
    return [Math.cos(a), Math.sin(a), (r.cone / 2) * (1 - r.edge), r.cone / 2];
  });
  const lightBox = Array.from({ length: 4 }, (_, i) => {
    const l = scene.lights[i];
    return l ? [l.box.x0 - l.x, l.box.y0 - l.y, l.box.x1 - l.x, l.box.y1 - l.y] : [0, 0, 0, 0];
  });
  const block = pack.sampling === 'block';
  const { glossy, metal } = pack.specular;
  return {
    ...skyAt(pack, hour),
    lights,
    colours,
    lightShape,
    lightSpot,
    lightBox,
    page: [scene.w, scene.h],
    blockSize: block ? 1 : B,
    ambient: pack.ambient,
    occlusion: pack.occlusion,
    shadow: [pack.shadow.strength, pack.shadow.softness],
    spec: [glossy.strength, glossy.tightness, metal.strength, metal.tightness],
    water: [pack.water.mix, pack.water.fade, pack.water.ripple],
    cellLighting: Number(block),
    bloom: pack.bloom,
    haze: [pack.haze.far, pack.haze.mid, pack.haze.near],
    shoulder: pack.grade.shoulder,
    levels: block && pack.levels !== undefined ? Math.min(8, Math.max(3, Math.round(pack.levels))) : 0,
    smoothNormal: Number(!block && pack.normals === 'smooth'),
    softAir: Number(pack.softAir),
    deferredAir: Number(block && pack.softAir),
  };
}

type Rect = { x: number; y: number; w: number; h: number };
export type HeldLight = { index: number; x: number; y: number };

function slot(effect: SkRuntimeEffect | null, name: string) {
  for (let i = 0; effect && i < effect.getUniformCount(); i++) {
    if (effect.getUniformName(i) === name) return effect.getUniform(i).slot;
  }
  return -1;
}

const lightSlot = slot(lightEffect, 'lights');
const clockSlot = slot(lightEffect, 'clock');
const displayLightSlot = slot(display, 'lights');

// Only these pixels depend on ripple time. Cache the bounds alongside the immutable
// material tile so moving a lamp does not rescan the rest of the page.
const waterBounds = new WeakMap<ShaderTile, Rect | null>();
function reflectingBounds(tile: ShaderTile) {
  const known = waterBounds.get(tile);
  if (known !== undefined) return known;
  const optics = tile.buffers[2];
  let left = tile.w;
  let top = tile.h;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < tile.h; y++) {
    for (let x = 0; x < tile.w; x++) {
      const code = optics[4 * (y * tile.w + x)];
      if (Math.floor(code / 27) % 4 !== 1) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  const bounds =
    right < 0
      ? null
      : {
          x: tile.x + left,
          y: tile.y + top,
          w: right - left + 1,
          h: bottom - top + 1,
        };
  waterBounds.set(tile, bounds);
  return bounds;
}

type Drawing = {
  inputs: SkShader[];
  lighting: number[];
  display: number[] | null;
  w: number;
  h: number;
  B: number;
};

function position(values: number[], offset: number, held: HeldLight | null) {
  'worklet';
  if (held && held.index >= 0 && held.index < 4) {
    values[offset + 4 * held.index] = held.x;
    values[offset + 4 * held.index + 1] = held.y;
  }
}

function drawPage(frame: Drawing, clock: number, held: HeldLight | null, water?: Rect[], base?: SkShader) {
  'worklet';
  const { w, h, B, inputs } = frame;
  const packed = frame.lighting.slice();
  packed[clockSlot] = clock;
  position(packed, lightSlot, held);
  const shader = lightEffect!.makeShaderWithChildren(packed, inputs);
  const paint = Skia.Paint();
  paint.setShader(shader);
  const bounds = Skia.XYWHRect(0, 0, w * B, h * B);
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(bounds);

  if (base && water) {
    const underlay = Skia.Paint();
    underlay.setShader(base);
    canvas.drawRect(bounds, underlay);
    underlay.dispose();
    for (const r of water) {
      canvas.drawRect(Skia.XYWHRect(r.x * B, r.y * B, r.w * B, r.h * B), paint);
    }
  } else {
    canvas.drawRect(bounds, paint);
  }
  const result = recorder.finishRecordingAsPicture();
  shader.dispose();
  paint.dispose();
  recorder.dispose();
  return result;
}

/** Record block lighting on the UI thread, in dependency order. The screen
 * recorder acquires the cell shader before its picture and paint are released. */
function drawBlocks(frame: Drawing, clock: number, held: HeldLight | null) {
  'worklet';
  const { w, h, B, inputs } = frame;
  const packed = frame.lighting.slice();
  packed[clockSlot] = clock;
  position(packed, lightSlot, held);
  const rect = Skia.XYWHRect(0, 0, w, h);
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(rect);
  const paint = Skia.Paint();
  const shader = lightEffect!.makeShaderWithChildren(packed, inputs);
  paint.setShader(shader);
  canvas.drawRect(rect, paint);
  const picture = recorder.finishRecordingAsPicture();
  shader.dispose();
  recorder.dispose();

  const cells = picture.makeShader(TileMode.Clamp, TileMode.Clamp, FilterMode.Nearest, undefined, rect);
  const packedDisplay = frame.display!.slice();
  position(packedDisplay, displayLightSlot, held);
  const enlarged = display!.makeShaderWithChildren(packedDisplay, [cells, ...inputs]);
  const outer = Skia.PictureRecorder();
  const bounds = Skia.XYWHRect(0, 0, w * B, h * B);
  const screen = outer.beginRecording(bounds);
  paint.setShader(enlarged);
  screen.drawRect(bounds, paint);
  const result = outer.finishRecordingAsPicture();
  outer.dispose();
  paint.dispose();
  enlarged.dispose();
  cells.dispose();
  picture.dispose();
  return result;
}

// Palette cycling can change a few material colours while the sky, light positions
// and shadow casters remain identical. Such frames can share the resting page.
// Reflections are drawn live, so their samples also see the current palette.
const comparisonCache = new WeakMap<ShaderTile, WeakMap<ShaderTile, Rect | false | null>>();
function changedMaterial(a: ShaderTile, b: ShaderTile): Rect | false | null {
  if (a === b) return null;
  let byTile = comparisonCache.get(a);
  if (!byTile) comparisonCache.set(a, (byTile = new WeakMap()));
  const previous = byTile.get(b);
  if (previous !== undefined) return previous;
  let x0 = a.w,
    y0 = a.h,
    x1 = -1,
    y1 = -1;
  for (let i = 0; i < a.w * a.h; i++) {
    let changed = false;
    for (let k = 4 * i; k < 4 * i + 4; k++) {
      if (a.buffers[1][k] !== b.buffers[1][k] || a.buffers[2][k] !== b.buffers[2][k]) {
        byTile.set(b, false);
        return false;
      }
      changed ||= a.buffers[0][k] !== b.buffers[0][k] || a.buffers[3][k] !== b.buffers[3][k];
    }
    if (changed) {
      const x = i % a.w,
        y = Math.floor(i / a.w);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  const bounds = x1 < 0 ? null : { x: a.x + x0, y: a.y + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  byTile.set(b, bounds);
  return bounds;
}

type Base = { scene: ShaderScene; shader: SkShader };

export function prepareLighting(
  scene: ShaderScene,
  inputs: SkShader[],
  pack: ShaderPack,
  hour: number,
  B: number,
  physicalBlock: number,
  reference?: Base,
  cacheContinuous = true,
  window: WindowInput = makeWindowInputs(pack, hour)(scene),
) {
  const values = { ...uniforms(scene, pack, hour, B), activeWindow: Number(window.field.active) };
  const drawing: Drawing = {
    inputs: [...inputs, window.mask],
    lighting: processUniforms(lightEffect!, { ...values, windowSky: window.sky.sky, clock: 0 }),
    display: pack.sampling === 'block' ? processUniforms(display!, { ...values, blockSize: B }) : null,
    w: scene.w,
    h: scene.h,
    B,
  };
  const resting = drawing.display ? null : drawPage(drawing, 0, null);
  const water =
    pack.water.mix && pack.water.ripple
      ? scene.tiles.map(reflectingBounds).filter((r): r is Rect => r !== null)
      : [];
  // SkPictureShader caps an individual cache tile at 4M pixels. Larger pages
  // use the direct path to retain continuous sampling at full physical resolution.
  const canCache = cacheContinuous && scene.w * scene.h * physicalBlock ** 2 <= 2048 ** 2;
  let base: SkShader | null = null;
  let regions = water;
  if (resting && canCache && water.length) {
    if (reference && reference.scene.windowField === window.field.pixels && JSON.stringify(reference.scene.lights) === JSON.stringify(scene.lights)) {
      const changes = scene.tiles.map((tile, i) => changedMaterial(reference.scene.tiles[i], tile));
      if (!changes.includes(false)) {
        base = reference.shader;
        regions = [...water, ...changes.filter((r): r is Rect => !!r)];
      }
    }
    base ??= resting.makeShader(TileMode.Clamp, TileMode.Clamp, FilterMode.Nearest);
  }
  const anchors = scene.lights.map(({ id, localX, localY }) => ({ id, localX, localY }));
  return { drawing, resting, base, regions, anchors, windowMask: window.mask, viewerHalo: window.halo,
    pageDaylight: window.pageDaylight, sampleScene: { ...scene, windowField: window.field.pixels } };
}

export type LightingFrame = ReturnType<typeof prepareLighting>;

type LiveFrame = Pick<LightingFrame, 'drawing' | 'resting' | 'base' | 'regions'>;

export function animatedLighting(frame: LiveFrame, clock: number, held: HeldLight | null): SkPicture {
  'worklet';
  if (!frame.resting) return drawBlocks(frame.drawing, clock, held);
  if (held) return drawPage(frame.drawing, clock, held);
  if (!frame.regions.length || clock === 0) return frame.resting;
  if (!frame.base) return drawPage(frame.drawing, clock, null);
  return drawPage(frame.drawing, clock, null, frame.regions, frame.base);
}
