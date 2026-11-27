import { WARM_CABIN } from '../../../blocks/packs/warmCabin';
import { TIMING, diffPieces } from '../../../blocks/transitions';
import { expandTree } from '../../../logic/expand';
import { compileRoom } from '../../../template/compile';
import type { RenderNode } from '../../../protocol';
import { motionLinks } from '../follow';
import { addFollowerMoves, offsetAt } from '../motion';
import type { PageBox } from '../pageLayout';
import { sceneFor } from '../pageScene';

const node = (id: string, type: string, children?: string[], follow?: string): RenderNode =>
  ({ id, type, props: {}, ...(children && { children }), ...(follow && { follow }) });

it('keeps a button label and a chain of followers on its pressed offset', () => {
  const nodes = [node('root', 'stack', ['button', 'a', 'b']), node('button', 'button', ['nested']),
    node('nested', 'text-frame'), node('a', 'text-frame', undefined, 'button'), node('b', 'text-frame', undefined, 'a')];
  const byId = new Map(nodes.map(n => [n.id, n]));
  const boxes: PageBox[] = nodes.map((n, i) => {
    const bounds = { x: 0, y: i * 10, w: 20, h: 8 };
    return { id: n.id, ...bounds, content: bounds };
  });
  const graph = motionLinks('root', byId);
  const scene = sceneFor(boxes, byId, WARM_CABIN, () => undefined,
    n => ({ node: n.id, text: n.id, colour: 'ink' }), 'button', undefined, 60, 20, false, graph.links);
  expect(scene.texts.map(t => [t.node, t.y])).toEqual([
    ['root', 0], ['button', 11], ['nested', 21], ['a', 31], ['b', 41],
  ]);
  expect(scene.pieces.find(p => p.id === 'nested')).toMatchObject({ y: 21, layoutY: 20 });
  expect(scene.motion.boxes.find(p => p.id === 'nested')?.y).toBe(20);
});

it('ignores the closing follow link and retains the stationary follower’s layout', () => {
  const nodes = [node('root', 'stack', ['pivot', 'first', 'second']),
    node('pivot', 'stack'), node('first', 'stack', undefined, 'second'), node('second', 'stack', undefined, 'first')];
  const graph = motionLinks('root', new Map(nodes.map(n => [n.id, n])));
  expect(graph.ignored).toEqual([{ node: 'second', pivot: 'first' }]);
  expect(graph.links.get('second')).toBe('root');

  const links = new Map([['label', 'pivot'], ['first', 'pivot'], ['second', 'first']]);
  const before = ['pivot', 'label', 'first', 'second'].map((id, i) => ({ id, art: 'a', x: 2, y: 5 * i, w: 3, h: 4 }));
  const after = before.map(box => box.id === 'pivot' || box.id === 'label' ? { ...box, x: 12 } : box);
  const changes = diffPieces(before, after);
  const returning = addFollowerMoves(changes, before, after, links);
  expect([...returning]).toEqual(['first', 'second']);
  expect(changes.filter(c => c.kind === 'move').map(c => c.to.x - c.from.x)).toEqual([10, 10, 10, 10]);
  const moving = { change: 'move' as const, start: 0, fromX: 0, fromY: 0, dx: 10, dy: 0, returning: true };
  expect(offsetAt(moving, TIMING.hop)).toEqual({ x: 10, y: 0 });
  expect(offsetAt(moving, 400)).toEqual({ x: 0, y: 0 });
});

it('compiles local follow references and resolves repeats within their instance', () => {
  const source = `<template blocks><stack>
    <stack v-for="n in 2" :key="n"><text-frame id="pivot">A</text-frame><text-frame id="caption" follow="pivot">B</text-frame></stack>
  </stack></template>`;
  const room = compileRoom(source, 'demo');
  const { nodes } = expandTree(room.pages[0].tree, {}, {}, { instance: 'p', arts: {} });
  expect(nodes.get('p/caption#2')?.follow).toBe('p/pivot#2');
  expect(nodes.get('p/caption#2')?.props.follow).toBeUndefined();
  expect(() => compileRoom(source.replace('follow="pivot"', 'follow="missing"'), 'demo')).toThrow('follows unknown node');
});
