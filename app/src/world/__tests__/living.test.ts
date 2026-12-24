/** What a place does beside standing still: it moves by itself, plays its changes, and outlives the app (docs/ui/design_world_engine.md §4.2, §5.3). */
import type { Art } from '../../blocks/types';
import type { RenderNode } from '../../protocol';
import type { PlaceClass } from './fixture';
import { around, engine, make, measurer, page, pixels, startEngine } from './fixture';

jest.mock('@shopify/react-native-skia', () => jest.requireActual('./skia').realSkia());
jest.mock('react-native-reanimated', () => ({ useDerivedValue: jest.fn(), useSharedValue: jest.fn(), useAnimatedReaction: jest.fn() }));
const mockFiles = new Map<string, Uint8Array>();
jest.mock('../shelfFiles', () => ({
  files: {
    there: true, names: () => [...mockFiles.keys()], read: async (n: string) => mockFiles.get(n)!, trim: () => undefined,
    write: async (n: string, b: Uint8Array) => void mockFiles.set(n, b),
  },
}));
jest.setTimeout(60000);
beforeAll(startEngine);
const until = async (check: () => boolean) => {
  for (let i = 0; i < 4000 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};
// Without light, which is slow here, except where the light is what matters.
const flat = { ...around, saving: true };

const flame = (rows: string[]) => ({ w: 4, h: 4, legend: { a: 'paint:honey', b: 'paint:rose' }, rows });
const FIRE: Art = { grain: 'block', base: [flame(['.aa.', 'aaaa', 'abba', '.bb.'])], frames: { fps: 4, sheets: [[flame(['.aa.', 'aaaa', 'abba', '.bb.'])], [flame(['a..a', '.aa.', 'abba', '.bb.'])]] } };
const withFire = () => {
  const source = page((n) => {
    n.set('fire', { id: 'fire', type: 'stack', props: {}, art: 'fire', cell: { x: 100, y: 4, w: 4, h: 4 } });
    n.set('top', { ...n.get('top')!, children: [...n.get('top')!.children!, 'fire'] });
  });
  return { ...source, art: (hash: string) => (hash === 'fire' ? FIRE : source.art(hash)) };
};

it.each([true, false])('makes the steps of what moves by itself, within its own bounds (power saving: %s)', async (saving) => {
  const place = make(false);
  place.fault = (e) => { throw e; };
  await place.show(withFire(), { ...around, saving });
  await until(() => !!place.live);
  const { at, pictures, ticks } = place.live!;
  expect(ticks).toHaveLength(pictures.length);
  // Two drawings, however long the loop is.
  expect(new Set(pictures).size).toBe(saving ? pictures.length : 2);
  const box = place.shown!.boxes.find((b) => b.id === 'fire')!;
  expect(at.x).toBeLessThanOrEqual(box.x);
  expect(at.x + at.w).toBeGreaterThanOrEqual(box.x + box.w);
  expect(at.w * at.h).toBeLessThan(0.25 * place.shown!.w * place.shown!.h);
  // With reduced motion it stands.
  place.surround({ calm: true });
  await until(() => place.live === null);
});

it('shows an art that stands in for another under the same name, and that one again afterwards', async () => {
  const place = make(false), first = withFire();
  await place.show(first, flat);
  const before = pixels(place);
  const other: Art = { grain: 'block', base: [flame(['bbbb', 'bbbb', 'bbbb', 'bbbb'])] };
  place.attend(true);
  await place.show({ ...first, instead: (hash) => (hash === 'fire' ? other : undefined) }, flat);
  expect(pixels(place).equals(before)).toBe(false);
  // It turned its page; it is not a new thing in the room.
  expect(place.shown!.moves).toBeNull();
  await place.show(first, flat);
  expect(pixels(place).equals(before)).toBe(true);
});

it('has nothing to move on a page that stands still', async () => {
  const place = make(false);
  await place.show(page(), flat);
  await place.settled();
  expect(place.live).toBeNull();
});

const list = (tasks: string[]) => page((n) => {
  n.set('body', { ...n.get('body')!, children: ['title', ...tasks, 'plain'] });
  for (const id of tasks) n.set(id, { id, type: 'checkbox', props: { label: id, checked: false }, events: ['change'] } as RenderNode);
});

it('plays a change while the user looks at it, and only then', async () => {
  const place = make(false);
  await place.show(list(['milk']), flat);
  await place.show(list(['milk', 'bread']), flat);
  expect(place.shown!.moves).toBeNull();
  place.attend(true);
  await place.show(list(['bread']), flat);
  const { actors, rest, texts, span } = place.shown!.moves!;
  // The one goes, the other and what lies below come up.
  expect(actors.map((a) => a.motion.change).sort()).toEqual(['move', 'move', 'remove']);
  expect(texts.bread).toMatchObject({ change: 'move', dx: 0 });
  expect(texts.bread.dy).toBeLessThan(0);
  expect(texts.bread.fromY).toBe(-texts.bread.dy);
  expect(rest).not.toBeNull();
  expect(span).toBeLessThan(2000);
  // The same page again is no change.
  const shown = place.shown;
  await place.show(list(['bread']), flat);
  expect(place.shown!.picture).toBe(shown!.picture);
  expect(place.shown!.moves).toBeNull();
});

it('lands exactly on the new picture', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- it draws, so it comes after Skia
  const { playMoves } = require('../moves') as typeof import('../moves');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createPicture, Skia } = require('@shopify/react-native-skia');
  const place = make(false);
  await place.show(list(['milk', 'bread']), flat);
  place.attend(true);
  await place.show(list(['bread']), flat);
  const { moves, picture, w, h, B } = place.shown!, after = pixels(place);
  const at = (age: number) => Buffer.from(engine.readCells(createPicture((c: Parameters<typeof playMoves>[0]) => {
    c.drawPicture(picture);
    playMoves(c, { ...moves!, particles: [] }, age, B, 1, Skia.Paint());
  }), w, h, B)!);
  expect(at(100).equals(after)).toBe(false);
  // At the end of its hop every piece is where the picture has it; only the shadows they throw come with that.
  const off = (cells: Buffer) => cells.filter((v, i) => Math.abs(v - after[i]) > 3).length / after.length;
  expect(off(at(100))).toBeGreaterThan(0.05);
  expect(off(at(330))).toBeLessThan(0.01);
});

it('lets the effects of a page fly when they are set off', async () => {
  const burst = (play: unknown) => page((n) => {
    n.set('party', { id: 'party', type: 'effect', props: { type: 'confetti', play } as RenderNode['props'], cell: { x: 50, y: 20, w: 1, h: 1 } });
    n.set('top', { ...n.get('top')!, children: [...n.get('top')!.children!, 'party'] });
  });
  const place = make(false);
  await place.show(burst(0), flat);
  place.attend(true);
  expect(place.shown!.moves).toBeNull();
  await place.show(burst(1), flat);
  expect(place.shown!.moves!.particles.length).toBeGreaterThan(5);
  expect(place.shown!.moves!.actors).toEqual([]);
});

it('says that a page with a region that scrolls by itself is not for it', async () => {
  const place = make(false);
  const long = page((n) => {
    n.set('hardness', { ...n.get('hardness')!, children: ['box'] });
    n.set('box', { id: 'box', type: 'scroll', props: {}, cell: { x: 0, y: 0, w: 80, h: 12 }, children: ['title', 'plain', 'task'] } as RenderNode);
    n.set('body', { ...n.get('body')!, children: ['hardness'] });
  });
  await place.show(long, flat).catch(() => undefined);
  expect(place.unfit).toBe(true);
  expect(place.shown).toBeNull();
});

describe('a picture outlives the app', () => {
  const start = () => Object.assign(new engine.Place('today', engine.pack.CALM_CABIN, engine.pack.CALM_CABIN_SHADER, measurer), { casts: true, shelved: true, pressedAhead: false }) as PlaceClass;
  const keepOne = async () => {
    mockFiles.clear();
    const first = start();
    await first.show(page(), flat);
    await until(() => mockFiles.size === 1);
    return first;
  };

  it('and is shown at the next start, before anything is drawn; then it is made again behind that', async () => {
    const first = await keepOne(), wanted = pixels(first), next = start();
    let go = () => undefined as void;
    next.before = () => new Promise((r) => { go = r; });
    await next.show(page(), flat);
    expect(next.drawn).toBeNull();
    expect(next.shown!.words).toEqual(first.shown!.words);
    expect(next.shown!.controls).toEqual(first.shown!.controls);
    let most = 0;
    pixels(next).forEach((v, i) => { most = Math.max(most, Math.abs(v - wanted[i])); });
    expect(most).toBeLessThanOrEqual(1);
    const { picture } = next.shown!;
    go();
    await until(() => !!next.drawn);
    // It is the very same page, so nothing is handed over twice.
    expect(next.shown!.picture).toBe(picture);
  });

  it('only for exactly what is there now', async () => {
    await keepOne();
    const next = start();
    next.before = () => new Promise(() => undefined);
    await next.show(page((n) => n.set('task', { ...n.get('task')!, props: { label: 'Call home', checked: true } })), flat);
    expect(next.drawn).not.toBeNull();
  });

  it('and one that cannot be read is drawn', async () => {
    await keepOne();
    for (const name of mockFiles.keys()) mockFiles.set(name, Uint8Array.of(1, 2, 3, 4, 5));
    const next = start();
    await next.show(page(), flat);
    expect(next.drawn).not.toBeNull();
  });
});
