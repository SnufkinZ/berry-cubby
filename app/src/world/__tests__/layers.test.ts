/** Near and far (docs/ui/design_world_engine.md §4.2): apart while the camera moves, and one picture again at rest. */
import type { SkCanvas, SkImage } from '@shopify/react-native-skia';

import type { RenderNode } from '../../protocol';
import type { Cast } from '../cast';
import type { Rect } from '../painter';
import { around, engine, make, page, startEngine } from './fixture';

jest.mock('@shopify/react-native-skia', () => jest.requireActual('./skia').realSkia());
jest.mock('react-native-reanimated', () => ({ useDerivedValue: jest.fn(), useSharedValue: jest.fn(), useAnimatedReaction: jest.fn() }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.setTimeout(60000);
beforeAll(startEngine);

const ready = async (check: () => boolean) => {
  for (let i = 0; i < 4000 && !check(); i++) await new Promise((r) => setTimeout(r, 2));
  expect(check()).toBe(true);
};
/** Everything of the page that has to do with near and far; the text and the buttons are kept short. */
const change = (n: Map<string, RenderNode>) => n.set('body', { ...n.get('body')!, children: ['title', 'hardness', 'fishes'] });

it.each([false, true])('is the still picture again when nothing moves (power saving: %s)', async (saving) => {
  const place = Object.assign(make(false), { casts: true });
  await place.show(page(change), { ...around, hour: 20.5, saving, depth: true });
  await ready(() => !!place.depth);
  const { near, far } = place.depth!, { w, h, px, picture, B, cast: whole } = place.shown!;
  /* eslint-disable @typescript-eslint/no-require-imports -- what draws makes its shaders when it loads */
  const { Skia, BlendMode, FilterMode, MipmapMode } = require('@shopify/react-native-skia') as typeof import('@shopify/react-native-skia');
  const { filling } = require('../pour') as typeof import('../pour');
  const { offscreen } = require('../offscreen') as typeof import('../offscreen');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const all: Rect = { x: 0, y: 0, w, h };
  const fill = (of: Cast) => {
    const f = filling(of);
    let steps = 0;
    while (!f.done) { f.next(); steps++; }
    return { image: f.image!, steps };
  };
  const draw = (at: Rect, how: (c: SkCanvas) => void) => {
    const t = offscreen(at.w * px, at.h * px)!;
    how(t.surface.getCanvas());
    t.surface.flush();
    return t.image();
  };
  const bytes = (image: SkImage) => Buffer.from(image.readPixels() as Uint8Array);
  // Drawn strip by strip on one thread and put together on another it is the picture.
  const still = fill(whole!), direct = draw(all, (c) => { c.scale(px / B, px / B); c.drawPicture(picture); });
  expect(still.steps).toBeGreaterThan(5);
  expect(bytes(still.image).equals(bytes(direct))).toBe(true);

  const lay = (c: SkCanvas, image: SkImage, at: Rect, paint = Skia.Paint()) =>
    c.drawImageRectOptions(image, Skia.XYWHRect(0, 0, image.width(), image.height()), Skia.XYWHRect(at.x * px, at.y * px, at.w * px, at.h * px), FilterMode.Nearest, MipmapMode.None, paint);
  const bare = fill(near!.casts!.bare).image, things = fill(near!.casts!.things).image, panes = fill(far!.casts!.panes).image;
  const views = far!.casts!.views.map((v) => ({ at: v.at, image: fill(v).image }));
  const hole = Skia.Paint();
  hole.setBlendMode(BlendMode.DstOut);
  const wall = draw(all, (c) => {
    lay(c, still.image, all);
    lay(c, bare, near!.at);
    lay(c, far!.casts!.holes, far!.at, hole);
    lay(c, panes, far!.at);
  });
  const again = bytes(draw(all, (c) => { views.forEach((v) => lay(c, v.image, v.at)); lay(c, wall, all); lay(c, things, near!.at); })), wanted = bytes(still.image);
  let most = 0;
  for (let i = 0; i < wanted.length; i++) most = Math.max(most, Math.abs(wanted[i] - again[i]));
  // Two layers of eight bits each, so a step or two of 255 may be lost.
  expect(most).toBeLessThanOrEqual(3);
  // The things themselves are whole and the wall under them has nothing of them.
  const inside = near!.mask.bytes.findIndex((v) => v === 255) / 4, x = inside % near!.at.w, y = (inside - x) / near!.at.w;
  expect(bytes(things)[4 * (y * px * near!.at.w * px + x * px) + 3]).toBe(255);
  expect(bytes(bare).equals(bytes(draw(near!.at, (c) => lay(c, still.image, { x: -near!.at.x, y: -near!.at.y, w, h }))))).toBe(false);
  // Its main colour is the wall's: birch, warm and light, whatever stands in front of it.
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(place.wall!.slice(i, i + 2), 16));
  expect(r > g && g > b && b > 40).toBe(true);
});

it('puts in front what stands free, and leaves on the wall what is written, pressed or in its way', async () => {
  const place = make(false);
  await place.show(page(change), { ...around, saving: true, depth: true });
  await ready(() => !!place.depth);
  const { near, far } = place.depth!, on = (r: Rect, id: string) => {
    const box = place.shown!.boxes.find((b) => b.id === id)!;
    return box.x < r.x + r.w && r.x < box.x + box.w && box.y < r.y + r.h && r.y < box.y + box.h;
  };
  expect(['lamp', 'plant'].map((id) => on(near!.at, id))).toEqual([true, true]);
  // The button, the vine over it, the can that follows it and the fish.
  expect(['hard', 'vine', 'can', 'fish'].map((id) => on(near!.at, id))).toEqual([false, false, false, false]);
  expect(on(far!.at, 'window')).toBe(true);
  // Only the panes are open, not the frame.
  const open = far!.mask.bytes.filter((_, i) => i % 4 === 3 && far!.mask.bytes[i]).length;
  expect(open).toBeGreaterThan(0.5 * far!.at.w * far!.at.h);
  expect(open).toBeLessThan(far!.at.w * far!.at.h);
});

it('keeps its layers while what they are made of stays, and has none while they are off', async () => {
  const place = make(false), here = { ...around, saving: true, depth: true };
  await place.show(page(change), here);
  await ready(() => !!place.depth);
  const old = place.depth;
  await place.show(page((n) => { change(n); n.set('title', { ...n.get('title')!, text: ['Two'] }); }), here);
  expect(place.depth).toBe(old);
  await place.show(page((n) => { change(n); n.set('lamp', { ...n.get('lamp')!, artValue: 0 }); }), here);
  expect(place.depth).toBeNull();
  // What they are drawn on stays meanwhile.
  expect(place.layersAt).toEqual({ near: old!.near!.at, far: old!.far!.at });
  await ready(() => !!place.depth);
  expect(place.depth!.stamp).not.toBe(old!.stamp);
  // The lamp's light is gone, so less of the wall is concerned.
  expect(place.layersAt).toEqual({ near: place.depth!.near!.at, far: place.depth!.far!.at });
  const bytes = place.imageBytes();
  place.surround({ depth: false });
  await ready(() => !place.depth);
  expect(place.layersAt).toBeNull();
  expect(place.imageBytes()).toBeLessThan(bytes);
  void engine;
});
