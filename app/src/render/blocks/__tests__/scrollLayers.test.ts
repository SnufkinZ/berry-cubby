import { art1, tile } from '../../../blocks/build';
import { requiresSharedScene } from '../../../blocks/playback';
import type { PageBox } from '../pageLayout';
import { scrollLayers } from '../scrollLayers';

const rect = (id: string, x: number, y: number, w: number, h: number, scrollParent?: string): PageBox =>
  ({ id, x, y, w, h, content: { x, y, w, h }, scrollParent });

const scroll = { ...rect('scroll', 5, 10, 30, 20), scrollHeight: 100 };
const nested = { ...rect('nested', 7, 50, 10, 10, 'scroll'), scrollHeight: 30 };
const row = rect('row', 8, 52, 8, 8, 'nested');
const outside = rect('outside', 5, 0, 30, 9);

it('keeps nested viewports in their parent and places each row in local coordinates once', () => {
  const { outer, layers } = scrollLayers([outside, scroll, nested, row], id => id === 'row' || id === 'outside');
  expect(outer.map(b => b.id)).toEqual(['outside', 'scroll']);
  expect(layers[0].children.map(b => b.id)).toEqual(['nested']);
  expect(layers[0].layers[0].region.content).toEqual({ x: 2, y: 40, w: 10, h: 10 });
  expect(layers[0].layers[0].children[0].content).toEqual({ x: 1, y: 2, w: 8, h: 8 });
});

it('keeps paint crossing a viewport in the page compositor in either tree order', () => {
  const cover = rect('cover', 7, 12, 5, 5);
  for (const boxes of [[cover, scroll, nested, row], [scroll, nested, row, cover]]) {
    const scene = scrollLayers(boxes, id => id === 'row' || id === 'cover');
    expect(scene.layers).toHaveLength(0);
    expect(scene.outer).toEqual(boxes);
  }
});

it('finds cross-surface materials in variants as well as in the base art', () => {
  const art = art1(tile(1, 1, 'planks:oak'));
  expect(requiresSharedScene(art)).toBe(false);
  const light = tile(1, 1, 'glow');
  const water = tile(1, 1, 'water');
  expect(requiresSharedScene({ ...art, states: { pressed: { sheets: [light] } } })).toBe(true);
  expect(requiresSharedScene(art1(water))).toBe(true);
});
