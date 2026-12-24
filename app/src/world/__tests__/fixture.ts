/** A page with everything that makes a picture hard, and places that show it, for the tests that draw for real. */
import { createHash } from 'node:crypto';

import type { Art } from '../../blocks/types';
import type { RenderNode } from '../../protocol';
import type { LabelContext, Measurer } from '../../view/measure';
import type { Place as PlaceClass, Source, Surroundings } from '../place';
import { rooms } from './rooms/generated';
import { startSkia } from './skia';

export type { PlaceClass };
/** Loaded once Skia is there: what draws makes its shaders when it loads. */
export const engine = {} as { Place: typeof PlaceClass; readCells: typeof import('../painter').readCells; products: typeof import('../products'); pack: typeof import('./calmCabin') };
export async function startEngine() {
  await startSkia();
  /* eslint-disable @typescript-eslint/no-require-imports */
  engine.Place = require('../place').Place;
  engine.readCells = require('../painter').readCells;
  engine.products = require('../products');
  engine.pack = require('./calmCabin');
  /* eslint-enable @typescript-eslint/no-require-imports */
}

export const arts = new Map<string, Art>(Object.values(rooms).flatMap((r) => Object.entries((r.artObjects ?? {}) as unknown as Record<string, Art>)));
const text = (v: unknown) => (Array.isArray(v) ? v.join('') : typeof v === 'string' ? v : '');
const context = { density: 1, column: 330, fontScale: 1, rtl: false, zoom: 1, script: 'Latn', language: 'en', format: text } as unknown as LabelContext;
export const measurer = async (): Promise<Measurer> => ({
  context: () => context,
  measure: async (probes) => probes.map(({ label, maxWidth }) => {
    const width = 9 * label.text.length, lines = Math.ceil(width / maxWidth);
    return { width: Math.min(width, maxWidth), height: lines * 1.4 * (label.size ?? 16) };
  }),
});

type Hash = string;
const hashes = (room: 'world-today' | 'world-her') => rooms[room].arts as Record<string, Hash>;
const node = (id: string, type: string, more: Partial<RenderNode> = {}): RenderNode => ({ id, type, props: {}, ...more });
const cell = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

/** A page with a window, a lamp, things that stand and one that follows, words, a list and both buttons. */
export function page(change: (n: Map<string, RenderNode>) => void = () => undefined): Source {
  const t = hashes('world-today'), h = hashes('world-her');
  const list = [
    node('main', 'page', { skin: t.wall, props: { gap: 3 }, children: ['top', 'body'] }),
    node('top', 'canvas', { children: ['sky', 'window', 'lamp', 'plant', 'me'] }),
    node('sky', 'stack', { art: t.sky, artValue: 1, depth: 'far', cell: cell(5, 4, 42, 36) }),
    node('window', 'stack', { art: t.window, cell: cell(3, 2, 46, 40) }),
    node('lamp', 'tap-area', { art: t.lamp, artValue: 1, events: ['tap'], cell: cell(60, 20, 16, 22) }),
    node('plant', 'stack', { art: t.plant, cell: cell(84, 23, 16, 19) }),
    node('me', 'me', { cell: cell(96, 44, 21, 21) }),
    node('body', 'stack', { props: { padding: 4, gap: 3 }, children: ['title', 'plain', 'task', 'hardness', 'fishes'] }),
    node('title', 'text-frame', { text: ['Now'], props: { size: 'title' } }),
    node('plain', 'button', { text: ['Drink'], events: ['click'] }),
    node('task', 'checkbox', { props: { label: 'Call home', checked: false }, events: ['change'] }),
    node('hardness', 'canvas', { children: ['hard', 'vine', 'can'] }),
    node('hard', 'button', { skin: h.round, text: ['Water'], events: ['click'], cell: cell(0, 6, 76, 19) }),
    node('vine', 'stack', { art: h.vine, cell: cell(3, 0, 30, 12) }),
    node('can', 'stack', { art: h.can, follow: 'hard', cell: cell(76, 9, 16, 12) }),
    node('fishes', 'canvas', { children: ['fish'] }),
    node('fish', 'tap-area', { art: t.fish, events: ['tap'], cell: cell(20, 0, 38, 24) }),
  ];
  const nodes = new Map(list.map((n) => [n.id, n]));
  change(nodes);
  return { root: 'main', nodes, art: (hash) => arts.get(hash) };
}
export const around: Surroundings = { hour: 17.5, saving: false, depth: false, rows: 140, chromeTop: 0, chromeBottom: 0 };
export const make = (ahead = true) => Object.assign(new engine.Place('test', engine.pack.CALM_CABIN, engine.pack.CALM_CABIN_SHADER, measurer), { pressedAhead: ahead });
export const pixels = (p: PlaceClass) => Buffer.from(engine.readCells(p.shown!.picture, p.shown!.w, p.shown!.h, p.shown!.B)!);
export const madeOf = (p: PlaceClass) => {
  const scene = p.drawn!.scene;
  return scene && JSON.stringify([scene.lights, scene.tiles.map((t) => t.buffers.map((b) => hashOf(b))), scene.windowField && hashOf(scene.windowField)]);
};
const hashOf = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('hex');
export const looksReady = async (p: PlaceClass) => {
  const wanted = p.shown!.controls.filter((c) => c.ours).length;
  for (let i = 0; i < 2000 && p.looks.size < wanted; i++) await new Promise((r) => setTimeout(r, 2));
  expect(p.looks.size).toBe(wanted);
};

export const lit = async (p: PlaceClass, hour: number) => {
  for (let i = 0; i < 4000 && p.lit !== hour; i++) await new Promise((r) => setTimeout(r, 2));
  expect(p.lit).toBe(hour);
};
