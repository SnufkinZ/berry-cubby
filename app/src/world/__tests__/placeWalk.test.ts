/** Made step by step is made from scratch (docs/ui/design_world_engine.md §7.4), over random changes. */
import type { RenderNode } from '../../protocol';
import { around, lit, madeOf, make, page, pixels, startEngine } from './fixture';

jest.mock('@shopify/react-native-skia', () => jest.requireActual('./skia').realSkia());
jest.mock('react-native-reanimated', () => ({ useDerivedValue: jest.fn(), useSharedValue: jest.fn(), useAnimatedReaction: jest.fn() }));
jest.setTimeout(600000);
beforeAll(startEngine);

/** A small generator, so that a failure can be repeated from its seed. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** `ENGINE_STEPS` makes the walk longer, for a run by hand; a difference prints its seed and its steps. */
const STEPS = Number(process.env.ENGINE_STEPS ?? 60);
it.each([[1, false], [2, false], [3, true], [4, false], [5, false]])('is the same made step by step and made from scratch (seed %i, power saving %s)', async (seed, saving) => {
  const next = random(seed), pickOne = <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)];
  const kept = make(false);
  let state = page().nodes as Map<string, RenderNode>, hour = 9;
  const done: string[] = [];
  for (let i = 0; i < STEPS; i++) {
    const n = new Map(state);
    const what = pickOne(['move', 'lamp', 'text', 'check', 'hour', 'grow', 'remove', 'window'] as const);
    const set = (id: string, more: Partial<RenderNode>) => { const old = n.get(id); if (old) n.set(id, { ...old, ...more }); };
    if (what === 'move') { const id = pickOne(['lamp', 'plant', 'window', 'can', 'vine']), c = n.get(id)?.cell; if (c) set(id, { cell: { ...c, x: Math.floor(next() * 70), y: Math.floor(next() * 30) } }); }
    if (what === 'lamp') set('lamp', { artValue: n.get('lamp')?.artValue ? 0 : 1 });
    if (what === 'text') set('title', { text: ['word '.repeat(1 + Math.floor(next() * 30))] });
    if (what === 'check') set('task', { props: { label: 'Call home', checked: !n.get('task')!.props.checked } });
    if (what === 'hour') hour = Math.floor(next() * 24);
    if (what === 'grow') set('main', { props: { gap: Math.floor(next() * 12) } });
    if (what === 'remove') set('top', { children: ['sky', 'window', 'lamp', 'plant', 'me'].filter(() => next() < 0.7) });
    if (what === 'window') set('window', { depth: pickOne(['mid', 'near']) });
    done.push(what);
    state = n;
    // Nodes out of the tree are not sent.
    const reach = new Map<string, RenderNode>();
    const walk = (id: string) => { const node = n.get(id)!; reach.set(id, node); node.children?.forEach(walk); };
    walk('main');
    const source = { ...page(), nodes: reach }, here = { ...around, hour, saving };
    await kept.show(source, here);
    await lit(kept, hour);
    const scratch = make(false);
    await scratch.show(source, here);
    // The materials, the lights and the sunlight byte for byte each time; the light drawn on the CPU is slow, so its pixels at the end.
    if (madeOf(kept) !== madeOf(scratch) || ((saving || i === STEPS - 1) && !pixels(kept).equals(pixels(scratch)))) throw new Error(`seed ${seed}: differs after ${done.join(', ')}`);
  }
});
