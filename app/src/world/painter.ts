/**
 * The still picture of a place (docs/ui/design_world_engine.md §4.2, §4.3): its
 * pieces become material tiles, the tiles a lit picture, or, in power saving, a
 * flat one. Both are a picture in points that the UI thread fills into an image
 * once. Runs on the JS thread; nothing here is called for a press.
 */
import { AlphaType, ColorType, createPicture, type SkPicture } from '@shopify/react-native-skia';

import { LOOP_MS, makeSceneBuilder, playback, rates, schedule, type Playback, type Tick } from '../blocks/playback';
import { makeShaderBuilder, skyAt, type ShaderScene, type ShaderTile } from '../blocks/shaderBuffers';
import type { ShaderPack, StylePack } from '../blocks/types';
import { flatWindowSky } from '../blocks/windowLightSky';
import type { CanvasPiece } from '../render/blocks/BlockCanvas';
import { recordScene, tileImage } from '../render/blocks/CanvasTiles';
import { canLight, makePageTextures, makeWindowInputs, prepareLighting, type LightingFrame } from '../render/blocks/shaderPicture';
import { flatLightness, shaderLightness, type ReadLightness } from '../render/blocks/statusBand';
import { offscreen } from './offscreen';
import { lump, note, product } from './products';

const KEPT_HOURS = 2;
const REST: Tick = { at: 0, phase: 0, ripple: 0, frames: {} };

export interface Rect { x: number; y: number; w: number; h: number }
export interface Page { pieces: readonly CanvasPiece[]; w: number; h: number; hour: number; saving: boolean }
export interface Drawn {
  /** In points, the whole page. */
  picture: SkPicture;
  /** What the pixels inside a rectangle were made of: equal stamps mean equal pixels. */
  stamp(at: Rect): string;
  /** The lit scene, for the ink of the text; none in power saving. */
  scene?: ShaderScene;
  /** How light a block is, for the icons of the status bar. */
  lightness: ReadLightness;
}
/** What of a page moves by itself (§4.2): one picture for each step of its loop, and water that ripples between them. */
export interface Live {
  at: Rect;
  ticks: number[];
  loop: number;
  pictures: SkPicture[];
  water: { frame: Pick<LightingFrame, 'drawing' | 'resting' | 'base' | 'regions'>; over: SkPicture | null }[] | null;
  /** To hold on to while this is shown. */
  scenes: ShaderScene[];
}

const ids = new WeakMap<object, number>();
let nextId = 1;
const idOf = (o: object) => {
  let id = ids.get(o);
  if (id === undefined) ids.set(o, (id = nextId++));
  return id;
};
const touches = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const sameScene = (a: ShaderScene, b: ShaderScene) => a.w === b.w && a.h === b.h && a.tiles.length === b.tiles.length &&
  a.tiles.every((t, i) => t === b.tiles[i]) && JSON.stringify(a.lights) === JSON.stringify(b.lights);

/** The smallest rectangle around all of them. */
export function union(all: readonly Rect[]): Rect | null {
  if (!all.length) return null;
  const x = Math.min(...all.map((r) => r.x)), y = Math.min(...all.map((r) => r.y));
  return { x, y, w: Math.max(...all.map((r) => r.x + r.w)) - x, h: Math.max(...all.map((r) => r.y + r.h)) - y };
}

/** Lets a finger's answer and everything else waiting go first. */
export const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function makePainter(pack: StylePack, shader: ShaderPack, B: number, physicalBlock: number) {
  const materials = makeShaderBuilder(pack, true);
  const flats = makeSceneBuilder(pack, false, true);
  const textures = makePageTextures();
  const fieldsSeen = new WeakSet<object>();
  /** The hour shown and the one that is about to replace it. */
  let suns: { hour: number; inputs: ReturnType<typeof makeWindowInputs> }[] = [];

  function sunlight(scene: ShaderScene, hour: number) {
    const sun = suns.find((s) => s.hour === hour) ?? { hour, inputs: makeWindowInputs(shader, hour) };
    suns = [sun, ...suns.filter((s) => s !== sun)].slice(0, KEPT_HOURS);
    const start = performance.now();
    const input = sun.inputs(scene);
    const ran = !fieldsSeen.has(input.field);
    fieldsSeen.add(input.field);
    note('sunlight', ran, performance.now() - start);
    return input;
  }
  /** The light that hangs in the air before a window or a lamp, over everything. */
  function haze({ viewerHalo }: LightingFrame): SkPicture | null {
    const layers = viewerHalo ? [...(viewerHalo.field ? [viewerHalo.field] : []), ...viewerHalo.lamps] : [];
    if (!layers.length) return null;
    return createPicture((canvas) => {
      canvas.scale(B, B);
      for (const { picture, x, y } of layers) {
        canvas.save();
        canvas.translate(x, y);
        canvas.drawPicture(picture);
        canvas.restore();
      }
    });
  }
  function frameOf(scene: ShaderScene, hour: number) {
    const window = sunlight(scene, hour);
    const frame = prepareLighting(scene, textures.page(scene), shader, hour, B, physicalBlock, undefined, false, window);
    const { resting } = frame;
    if (!resting) throw new Error('The style draws its light block by block, which has no still picture');
    const over = haze(frame);
    const picture = over ? createPicture((canvas) => {
      canvas.drawPicture(resting);
      canvas.drawPicture(over);
    }) : resting;
    return { window, frame, over, picture };
  }
  function light(scene: ShaderScene, hour: number): Drawn {
    const { window, frame, picture } = frameOf(scene, hour), halo = frame.viewerHalo;
    const around = JSON.stringify([hour, idOf(window.field), scene.lights, halo && [halo.field, ...halo.lamps].map((l) => l && [idOf(l.picture), l.x, l.y])]);
    return {
      picture,
      scene: frame.sampleScene,
      lightness: shaderLightness(frame.sampleScene, skyAt(shader, hour), shader),
      stamp: (at) => around + scene.tiles.filter((t) => touches(t, at)).map(idOf).join(),
    };
  }
  function flat(built: Playback, sky: string): Drawn {
    const tiles = built.tiles.map((t) => ({ ...t, images: [tileImage(t.keys[0], built.data.get(t.keys[0])!)] }));
    return {
      picture: recordScene(tiles, 0, B),
      lightness: flatLightness(built),
      stamp: (at) => sky + built.tiles.filter((t) => touches({ x: t.tx, y: t.ty, w: t.w, h: t.h }, at)).map((t) => t.keys[0]).join(),
    };
  }
  const flatTiles = ({ pieces, w, h, hour }: Page) => playback(pieces, pack, w, h, true, flats, flatWindowSky(shader, hour));
  const lit = (page: Page) => canLight && !page.saving;

  const tiles = product('tiles', (pieces: Page['pieces'], w: number, h: number) => materials.build(pieces, w, h, REST), sameScene);
  const lighting = product('light', light, undefined, KEPT_HOURS);
  const fallback = product('flat', (pieces: Page['pieces'], w: number, h: number, hour: number) =>
    flat(flatTiles({ pieces, w, h, hour, saving: true }), flatWindowSky(shader, hour)), undefined, KEPT_HOURS);

  return {
    /** What stands still, as a picture. Runs only what `page` changed. */
    draw(page: Page): Drawn {
      if (!lit(page)) return fallback(page.pieces, page.w, page.h, page.hour);
      return lighting(tiles(page.pieces, page.w, page.h), page.hour);
    },
    /** The same page once more with other pieces, by the same path, leaving the products as they are. */
    also(page: Page): Drawn {
      if (!lit(page)) return flat(flatTiles(page), '');
      return light(materials.build(page.pieces, page.w, page.h, REST), page.hour);
    },
    /**
     * Everything `draw` will need that can be made piece by piece, with a pause after each
     * part, so that a place nobody waits for never holds the thread long.
     */
    async warm(page: Page, stopped: () => boolean): Promise<void> {
      const builder = lit(page) ? materials : flats;
      for (const piece of page.pieces) {
        lump('materials', () => builder.raster(piece, REST));
        await breathe();
        if (stopped()) return;
      }
      if (!lit(page)) return;
      // A page cut short shares its upper tiles with the whole one, so each round adds one row of them.
      for (let h = 32; h < page.h; h += 32) {
        lump('materials', () => materials.build(page.pieces, page.w, h, REST));
        await breathe();
        if (stopped()) return;
      }
    },
    /** What moves by itself on it, made step by step; null when nothing does. */
    async live(page: Page, still: Drawn, stopped: () => boolean): Promise<Live | null> {
      if (!lit(page)) {
        const { cycle, ripple, frames } = rates(page.pieces, pack);
        if (!cycle && !ripple && !Object.keys(frames).length) return null;
        const built = playback(page.pieces, pack, page.w, page.h, false, flats, flatWindowSky(shader, page.hour));
        const moving = built.tiles.filter((t) => t.keys.length > 1).map((t) => ({ ...t, images: t.keys.map((k) => tileImage(k, built.data.get(k)!)) }));
        const at = union(moving.map((t) => ({ x: t.tx, y: t.ty, w: t.w, h: t.h })));
        return at && { at, ticks: built.ticks, loop: built.loop, pictures: built.ticks.map((_, i) => recordScene(moving, i, B)), water: null, scenes: [] };
      }
      // A drawing comes round again after as many steps as it has sheets.
      const sheets = new Map(page.pieces.map((p) => [p.id, p.art.frames?.sheets.length ?? 1]));
      const steps = schedule({ ...rates(page.pieces, materials.clean), ripple: 0 })
        .map((step) => ({ ...step, frames: Object.fromEntries(Object.entries(step.frames).map(([id, i]) => [id, i % sheets.get(id)!])) }));
      const scenes = [materials.build(page.pieces, page.w, page.h, REST)];
      const first = frameOf(scenes[0], page.hour), wet = first.frame.regions.length > 0;
      if (steps.length < 2 && !wet) return null;
      const frames = [first], areas: (Rect | null)[] = [...first.frame.regions];
      const cells = steps.length > 1 ? readCells(still.picture, page.w, page.h, B) : null;
      for (const step of steps.slice(1)) {
        await breathe();
        if (stopped()) return null;
        const scene = lump('live', () => materials.build(page.pieces, page.w, page.h, step));
        // Within a loop most steps come round again.
        const known = scenes.findIndex((s) => sameScene(s, scene));
        scenes.push(scene);
        if (known >= 0) {
          frames.push(frames[known]);
          continue;
        }
        const next = lump('live', () => frameOf(scene, page.hour));
        frames.push(next);
        areas.push(...next.frame.regions, changedBlocks(scenes[0], scene));
        const now = cells && lump('read', () => readCells(next.picture, page.w, page.h, B));
        if (cells && now) areas.push(changedArea(cells, now, page.w, page.h));
      }
      const at = union(areas.filter((r): r is Rect => !!r));
      return at && {
        at, ticks: steps.map((t) => t.at), loop: LOOP_MS, pictures: frames.map((f) => f.picture), scenes: frames.map((f) => f.frame.sampleScene),
        water: wet ? frames.map(({ frame: { drawing, resting, regions }, over }) => ({ frame: { drawing, resting, base: null, regions }, over })) : null,
      };
    },
    raster: (piece: CanvasPiece, saving: boolean) => (canLight && !saving ? materials : flats).raster(piece, REST),
    /** Lets go of the textures of tiles no longer drawn. */
    keep: (scenes: readonly (ShaderScene | undefined)[]) => textures.keep(new Set<ShaderTile>(scenes.flatMap((s) => s?.tiles ?? []))),
    sky: (hour: number) => skyAt(shader, hour),
  };
}
export type Painter = ReturnType<typeof makePainter>;

/** The picture at one pixel a block, for finding out where two differ. */
export function readCells(picture: SkPicture, w: number, h: number, B: number): Uint8Array | null {
  const target = offscreen(w, h);
  if (!target) return null;
  const canvas = target.surface.getCanvas();
  canvas.scale(1 / B, 1 / B);
  canvas.drawPicture(picture);
  target.surface.flush();
  const image = target.image();
  const bytes = image.readPixels(0, 0, { width: w, height: h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
  image.dispose();
  target.done();
  return bytes as Uint8Array | null;
}

/** Where two scenes are made of different blocks, one block larger on every side. A picture read at a point a block can miss a small change; this cannot. */
function changedBlocks(a: ShaderScene, b: ShaderScene): Rect | null {
  const found: Rect[] = [];
  b.tiles.forEach((tile, t) => {
    const was = a.tiles[t];
    if (was === tile) return;
    let left = tile.w, top = tile.h, right = -1, bottom = -1;
    for (let i = 0; i < tile.w * tile.h; i++) {
      if (tile.buffers.every((bytes, k) => [0, 1, 2, 3].every((c) => bytes[4 * i + c] === was.buffers[k][4 * i + c]))) continue;
      const x = i % tile.w, y = (i - x) / tile.w;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
    if (right >= 0) found.push({ x: tile.x + left, y: tile.y + top, w: right - left + 1, h: bottom - top + 1 });
  });
  const all = union(found);
  if (!all) return null;
  const x = Math.max(0, all.x - 1), y = Math.max(0, all.y - 1);
  return { x, y, w: Math.min(b.w, all.x + all.w + 1) - x, h: Math.min(b.h, all.y + all.h + 1) - y };
}

/** The smallest rectangle, one block larger on every side, outside which the two are the same. */
export function changedArea(a: Uint8Array, b: Uint8Array, w: number, h: number): Rect | null {
  let left = w, top = h, right = -1, bottom = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      if (a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  if (right < 0) return null;
  left = Math.max(0, left - 1);
  top = Math.max(0, top - 1);
  return { x: left, y: top, w: Math.min(w, right + 2) - left, h: Math.min(h, bottom + 2) - top };
}
