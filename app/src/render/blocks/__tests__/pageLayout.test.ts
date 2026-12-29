import type { State } from '../../../blocks/types';
import { resolveArt } from '../../../blocks/stageA';
import { makeShaderBuilder } from '../../../blocks/shaderBuffers';
import { makeSceneBuilder, playback } from '../../../blocks/playback';
import { art1, rect, sheet } from '../../../blocks/build';
import { WARM_CABIN as cabin } from '../../../blocks/packs/warmCabin';
import { checkPack } from '../../../blocks/gate';
import type { RenderNode } from '../../../protocol';
import { applyScroll, canvasHeight, layoutPage, scrollAt, skinFor } from '../pageLayout';
import { pageLabel } from '../pageText';
import { sceneFor } from '../pageScene';

function n(id: string, type: string, props: RenderNode['props'] = {}, children?: string[]): RenderNode {
  return { id, type, props, children };
}
const tree = (...nodes: RenderNode[]) => new Map(nodes.map((node) => [node.id, node]));
const none = () => undefined;
const noText = () => ({ w: 0, h: 0 });

it('wraps content in whole blocks, with the border reserving space and artwork independent of reflow', () => {
  const nodes = tree(
    n('row', 'row', { gap: 1, padding: 1 }, ['a', 'b', 'c']),
    n('a', 'button'),
    n('b', 'button'),
    n('c', 'button'),
  );
  const run = (rtl: boolean) =>
    layoutPage(
      'row',
      nodes,
      35,
      15,
      rtl,
      (node) => skinFor(node, cabin, none),
      (node) => (node.id === 'row' ? { w: 0, h: 0 } : { w: 8.8, h: 12.3 }),
    );
  const [root, a, b, c] = run(false);
  expect([a.x, a.y, a.w, a.h, a.content.x, a.content.y]).toEqual([1, 1, 15, 17, 4, 3]);
  expect([b.x, c.x, c.y, root.h]).toEqual([17, 1, 19, 37]);
  expect(run(true)[1].x).toBe(root.w - a.x - a.w);
  const oversized = art1(rect(80, 80, 'stone:jade'));
  expect(layoutPage('row', nodes, 35, 15, false, () => oversized, noText)[2].y).toBe(1);
});

it('grows a canvas child below its anchored position without moving a sibling, including in RTL', () => {
  const nodes = tree(
    n('root', 'canvas', {}, ['sign', 'other']),
    { ...n('sign', 'text-frame'), cell: { x: 2, y: 1, w: 30, h: 8, anchor: 'end' } },
    { ...n('other', 'text-frame'), cell: { x: 0, y: 14, w: 10, h: 2, anchor: 'center' } },
  );
  for (const rtl of [true, false]) {
    const run = (height: number) =>
      layoutPage('root', nodes, 106, 15, rtl, none, (node) => ({ w: 3, h: node.id === 'sign' ? height : 0 }));
    const [root, sign, other] = run(22.1);
    expect([root.h, sign.h, sign.x, other.x]).toEqual([24, 23, rtl ? 2 : 74, 48]);
    expect(other).toEqual(run(1)[2]);
  }
});

it('clips scrolled children and preserves the declared scroll viewport', () => {
  const nodes = tree(
    n('root', 'canvas', {}, ['scroll']),
    { ...n('scroll', 'scroll', {}, ['label']), cell: { x: 2, y: 1, w: 20, h: 10 } },
    n('label', 'text-frame'),
  );
  const base = layoutPage(
    'root',
    nodes,
    106,
    15,
    false,
    none,
    (n) => ({ w: 0, h: n.id === 'label' ? 25 : 0 }),
  );
  const [, scroll, label] = applyScroll(base, new Map([['scroll', 100]]));
  expect([scroll.h, scroll.scrollHeight, label.y]).toEqual([10, 25, -14]);
  expect(label.clip).toEqual(scroll.content);
  expect(scrollAt([scroll, { ...scroll, id: 'nested', clip: { x: 2, y: 1, w: 5, h: 4 } }], 10, 5)?.id).toBe(
    'scroll',
  );
  expect(scrollAt([{ ...scroll, scrollHeight: scroll.content.h }], 3, 2)).toBeUndefined();
});

it('reuses measured geometry and recomputes nested viewport intersections for each offset', () => {
  const nodes = tree(
    n('root', 'canvas', {}, ['outer', 'sibling']),
    { ...n('outer', 'scroll', {}, ['canvas']), cell: { x: 0, y: 10, w: 30, h: 10 } },
    n('canvas', 'canvas', {}, ['inner']),
    { ...n('inner', 'scroll', {}, ['label']), cell: { x: 2, y: 12, w: 20, h: 8 } },
    n('label', 'text-frame'), { ...n('sibling', 'stack'), cell: { x: 0, y: 25, w: 30, h: 4 } },
  );
  const measure = jest.fn((node: RenderNode) => ({ w: 0, h: node.id === 'label' ? 40 : 0 }));
  const base = layoutPage('root', nodes, 30, 15, false, none, measure);
  expect(applyScroll(base, new Map())[4].clip?.h).toBe(0);
  const result = applyScroll(base, new Map([['outer', 9], ['inner', 3]]));
  expect(result[4]).toMatchObject({ y: 10, content: { y: 10 }, clip: { x: 2, y: 13, w: 20, h: 7 } });
  expect(result[5]).toBe(base[5]);
  expect(base[4].y).toBe(22);
  expect(measure).toHaveBeenCalledTimes(nodes.size);
});

it('draws the button skin and then its art in the same box before the following node', () => {
  const arts = new Map([
    ['sign', art1(rect(3, 3, 'planks:oak'))],
    ['star', art1(sheet(3, 3, (x, y) => x === 1 && y === 1 ? 'stone:jade' : null))],
  ]);
  const get = (hash: string) => arts.get(hash);
  const nodes = tree(n('page', 'stack', {}, ['button', 'next']),
    { ...n('button', 'button'), skin: 'sign', art: 'star' }, { ...n('next', 'button'), art: 'star' });
  const boxes = layoutPage('page', nodes, 3, 3, false, node => skinFor(node, cabin, get), noText);
  const { pieces } = sceneFor(boxes, nodes, cabin, get, none, 'button');
  expect(pieces.map(p => p.hash)).toEqual([cabin.page.backdrop, 'sign', 'star', 'star']);
  expect(pieces[2]).toMatchObject({ node: 'button', x: pieces[1].x, y: pieces[1].y, size: pieces[1].size, variant: pieces[1].variant });
  const scene = makeSceneBuilder(cabin).scene(pieces, 3, 6, { at: 0, phase: 0, ripple: 0, frames: {} });
  expect([scene.ref[0], scene.ref[4]]).toEqual(['planks:oak', 'stone:jade']);
});

it('bounds clipped rasters across 100 scroll offsets and retains recently used clips', () => {
  const builder = makeSceneBuilder(cabin);
  const piece = { id: 'content', hash: 'board', x: 0, art: art1(rect(1, 120, 'planks:oak')) };
  const draw = (offset: number) => builder.raster({ ...piece, y: -offset, clip: { x: 0, y: 0, w: 1, h: 10 } },
    { at: 0, phase: 0, ripple: 0, frames: {} });
  const first = draw(0);
  const frequent = draw(1);
  for (let offset = 2; offset < 100; offset++) {
    expect(draw(offset).cells[offset]?.ref).toBe('planks:oak');
    expect(draw(1)).toBe(frequent);
    expect(builder.clippedRasterCount).toBeLessThanOrEqual(64);
  }
  expect(draw(0)).not.toBe(first);
  builder.clear();
  expect(builder.clippedRasterCount).toBe(0);
});

it('invalidates cached fallback tiles when only the scroll clip changes', () => {
  const builder = makeSceneBuilder(cabin);
  const piece = { id: 'sign', hash: 'sign', x: 0, y: 0, art: art1(rect(4, 1, 'planks:oak')) };
  const draw = (width: number) => {
    const output = playback([{ ...piece, clip: { x: 0, y: 0, w: width, h: 1 } }], cabin, 4, 1, true, builder);
    return output.data.get(output.tiles[0].keys[0])!.bytes;
  };
  expect(draw(4)[15]).toBe(255);
  expect(draw(1)[15]).toBe(0);
});

it('changing a frame from default ink to lit=1 changes only its glyphs, never the cells beneath', () => {
  const builder = makeShaderBuilder(cabin);
  function draw(lit?: number) {
    const note = { ...n('note', 'text-frame', lit === undefined ? {} : { lit }), text: ['Read'] };
    const nodes = tree(n('root', 'stack', {}, ['note']), note);
    const boxes = layoutPage('root', nodes, 20, 15, false, none, () => ({ w: 10, h: 3 }));
    const page = sceneFor(boxes, nodes, cabin, none,
      node => pageLabel(node, cabin, String, 'latin', false, 1));
    const scene = builder.build(page.pieces, 20, 12, { at: 0, phase: 0, ripple: 0, frames: {} });
    return { weight: page.texts[0].lit, tile: scene.tiles[0] };
  }
  const normal = draw();
  expect(normal.weight).toBeUndefined();
  expect(draw(0).tile).toBe(normal.tile);
  const lit = draw(1);
  expect(lit.weight).toBe(1);
  expect(lit.tile).toBe(normal.tile);
});

it('puts a native photo into the same tree-order cover layers as text', () => {
  const photo = n('photo', 'image', { src: 'file:///trip.jpg', label: 'The walk' });
  const nodes = tree(n('root', 'stack', {}, ['photo', 'cover']), photo, {
    ...n('cover', 'stack'),
    art: 'cover-ref',
  });
  const boxes = layoutPage('root', nodes, 106, 15, false, none, noText);
  const { pieces, texts } = sceneFor(
    boxes,
    nodes,
    cabin,
    () => cabin.skins.button,
    (node) => pageLabel(node, cabin, (value) => String(value ?? ''), 'latin', false, 1),
  );
  expect(pieces.map((p) => p.id)).toEqual(['/backdrop', 'photo', 'cover']);
  expect(texts[0].photo).toEqual({ uri: 'file:///trip.jpg', label: 'The walk' });
});

// Platform-measured glyph heights in points from the bundled practice board at 320 pt / DPR 1.
it.each([
  ['en', [19, 19, 19], [86, 86, 86]],
  ['zh-Hans', [21, 21, 21], [48, 96, 48]],
  ['pseudo', [19, 38, 19], [129, 172, 86]],
] as const)('acceptance 17 grows each sign around its glyphs at both text sizes in %s', (_, small, large) => {
  const ids = ['a', 'b', 'c'];
  const nodes = tree(
    n('tasks', 'list', { padding: 3, gap: 2 }, ids),
    ...ids.map((id) => n(id, 'text-frame')),
  );
  const heights = [small, large].map((measured) => {
    const [list, ...signs] = layoutPage(
      'tasks',
      nodes,
      106,
      15,
      false,
      (node) => (node.type === 'text-frame' ? cabin.skins.button : undefined),
      (node) => ({ w: 0, h: node.type === 'text-frame' ? measured[ids.indexOf(node.id)] / 3 : 0 }),
    );
    let bottom = 1;
    for (const [i, sign] of signs.entries()) {
      expect(sign.y).toBe(bottom + 2);
      expect(sign.content.h).toBe(Math.ceil(measured[i] / 3));
      expect(sign.h).toBe(sign.content.h + 4);
      expect(sign.x).toBe(3);
      expect(sign.w).toBe(100);
      bottom = sign.y + sign.h;
    }
    expect(list.h).toBe(bottom + 3);
    return signs.map((sign) => sign.h);
  });
  expect(heights[1].every((h, i) => h > heights[0][i])).toBe(true);
});

it('acceptance 16 uses the selected pack for each default, retaining only the authored override', () => {
  const controls = ['button', 'checkbox', 'switch', 'input', 'portal'];
  const nodes = tree(
    n('root', 'stack', {}, [...controls, 'mine', 'plain']),
    ...controls.map((kind) => n(kind, kind)),
    { ...n('mine', 'button'), skin: 'hash' },
    n('plain', 'text-frame'),
  );
  nodes.set('checkbox', {
    ...n('checkbox', 'checkbox', { checked: true, selected: true, disabled: true }),
    artValue: 2,
  });
  const custom = art1(rect(1, 1, 'planks:oak'));
  const get = (hash: string) => (hash === 'hash' ? custom : undefined);
  const alternate = { ...cabin, id: 'other', skins: { ...cabin.skins, button: cabin.skins.portal } };
  for (const pack of [cabin, alternate]) {
    const boxes = layoutPage('root', nodes, 106, 15, false, (node) => skinFor(node, pack, get), noText);
    const { pieces } = sceneFor(boxes, nodes, pack, get, none, 'button', 'checkbox');
    for (const [kind, skin] of Object.entries(pack.skins))
      expect(pieces.find((p) => p.id === kind)?.art).toBe(skin);
    expect(pieces.find((p) => p.id === 'checkbox')?.variant).toEqual({
      states: new Set(['focus', 'checked', 'disabled', 'selected']),
      value: 2,
    });
    expect(pieces.find((p) => p.id === 'mine')?.art).toBe(custom);
    expect(pieces.find((p) => p.id === 'plain')).toBeUndefined();
    expect(pieces.find((p) => p.id === 'button')?.variant?.states?.has('pressed')).toBe(true);
  }
  expect(checkPack({ ...cabin, skins: { ...cabin.skins, input: custom } })).toContainEqual({
    kind: 'bad-skin',
    detail: 'input',
  });
});

it('fills the visible height with the pack backdrop on short pages', () => {
  const nodes = tree(n('root', 'stack'));
  const boxes = layoutPage('root', nodes, 106, 15, false, none, noText);
  const { pieces } = sceneFor(boxes, nodes, cabin, none, none, undefined, undefined, canvasHeight(boxes[0].h, 659, 12, 3));
  expect(canvasHeight(300, 659, 13, 3)).toBe(305);
  expect(pieces[0]).toMatchObject({ hash: cabin.page.backdrop, size: { w: 106, h: 220 } });
});

it('preserves the checkbox tick and moving switch knob when focused and disabled', () => {
  const cell = (kind: 'checkbox' | 'switch', checked: boolean, x: number, y: number) => {
    const states = new Set<State>(['disabled', 'focus']);
    if (checked) states.add('checked');
    const r = resolveArt(cabin.skins[kind], cabin, { states }, { w: 70, h: 22 });
    return r.cells[y * r.w + x]?.ref;
  };
  expect(cell('checkbox', false, 4, 8)).toBe('paint:cream');
  expect(cell('checkbox', true, 4, 8)).toBe('paint:ink');
  expect([3, 7].map(x => cell('switch', false, x, 7))).toEqual(['paint:cream', 'paint:ink']);
  expect([3, 7].map(x => cell('switch', true, x, 7))).toEqual(['paint:ink', 'paint:cream']);
});

it('draws one box beside the first line of a checkbox, however many lines its words take', () => {
  const box = (h: number) => {
    const r = resolveArt(cabin.skins.checkbox, cabin, { states: new Set<State>() }, { w: 70, h });
    return Array.from({ length: h }, (_, y) => y).filter((y) => y > 0 && y < h - 1 && r.cells[y * r.w + 2]?.ref === 'planks:ash');
  };
  expect(box(16)).toEqual([5, 6, 7, 8, 9, 10]);
  expect(box(60)).toEqual(box(16));
});
