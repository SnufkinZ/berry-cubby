/**
 * The still picture of a place (docs/ui/design_world_engine.md §4.2, §4.3): its
 * pieces become material tiles, the tiles a lit picture, or, in power saving, a
 * flat one. Both are a picture in points that the UI thread fills into an image
 * once. Runs on the JS thread; nothing here is called for a press.
 */
import { AlphaType, ColorType, type SkPicture } from '@shopify/react-native-skia';

import { makeSceneBuilder, playback, type Playback, type Tick } from '../blocks/playback';
import { makeShaderBuilder, skyAt, type ShaderScene, type ShaderTile } from '../blocks/shaderBuffers';
import type { ShaderPack, StylePack } from '../blocks/types';
import { flatWindowSky } from '../blocks/windowLightSky';
import type { CanvasPiece } from '../render/blocks/BlockCanvas';
import { recordScene, tileImage } from '../render/blocks/CanvasTiles';
import { canLight, makePageTextures, makeWindowInputs, prepareLighting } from '../render/blocks/shaderPicture';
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
  function light(scene: ShaderScene, hour: number): Drawn {
    const window = sunlight(scene, hour);
    const frame = prepareLighting(scene, textures.page(scene), shader, hour, B, physicalBlock, undefined, false, window);
    if (!frame.resting) throw new Error('The style draws its light block by block, which has no still picture');
    const around = JSON.stringify([hour, idOf(window.field), scene.lights]);
    return {
      picture: frame.resting,
      scene: frame.sampleScene,
      stamp: (at) => around + scene.tiles.filter((t) => touches(t, at)).map(idOf).join(),
    };
  }
  function flat(built: Playback, sky: string): Drawn {
    const tiles = built.tiles.map((t) => ({ ...t, images: [tileImage(t.keys[0], built.data.get(t.keys[0])!)] }));
    return {
      picture: recordScene(tiles, 0, B),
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
