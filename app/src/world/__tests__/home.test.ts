/** The home of the prototype: its places are ready one after the other, whatever happens meanwhile (docs/ui/design_world_engine.md §5.1). */
import { DataStore } from '../../data/store';
import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { createEngine } from '../../engine/host/layer';
import { wasmCore } from '../../engine/__tests__/wasmCore';
import type { RoomPackage } from '../../engine/types';
import type { Measurer } from '../../view/measure';
import type { Home as HomeClass } from '../home';
import { rooms } from '../rooms/generated';
import { arts, measurer, startEngine } from './fixture';

jest.mock('@shopify/react-native-skia', () => jest.requireActual('./skia').realSkia());
jest.mock('react-native-reanimated', () => ({ useDerivedValue: jest.fn(), useSharedValue: jest.fn(), useAnimatedReaction: jest.fn() }));
const mockMeasure: { now: () => Promise<Measurer> } = { now: () => measurer() };
jest.mock('../../view/measure', () => ({ measurer: () => mockMeasure.now() }));
jest.mock('../../data/sqlite', () => ({ deviceStore: { listeners: new Set() } }));
jest.mock('../../engine/platform', () => ({ platform: {} }));
jest.setTimeout(60000);
beforeAll(startEngine);

const until = async (check: () => boolean) => {
  for (let i = 0; i < 500 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};
// Power saving throughout: what is tested is the order of things, and the light is slow without a graphics card.
const around = { saving: true, depth: false, rows: 140, chromeTop: 0, chromeBottom: 0 };
const packages = Object.fromEntries(Object.entries(rooms).map(([id, { artObjects: _a, ...pkg }]) => [id, pkg as RoomPackage]));

async function setUp(act: (home: HomeClass, problems: string[]) => Promise<void>) {
  const wasm = wasmCore(), db = testDatabase(), problems: string[] = [];
  const source = { readArt: (h: string) => arts.get(h)!, resolve: (p: RoomPackage) => p, subscribe: () => () => undefined };
  const engine = createEngine(wasm.core, packages, undefined, new DataStore(() => db.connection), source);
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- it draws, so it comes after Skia
  const { Home } = require('../home') as typeof import('../home');
  const home = new Home(['world-today', 'world-her'], around, engine);
  home.look((room, p) => problems.push(`${room} ${p.code}`), () => undefined);
  try {
    await act(home, problems);
  } finally {
    home.close();
    mockMeasure.now = () => measurer();
    await wasm.close();
  }
}

it('goes on to the next place although the surroundings changed while the first was made', () => setUp(async (home, problems) => {
  // The first picture is held up until the change has come.
  let open = () => undefined as void, asked = 0;
  const gate = new Promise<void>((r) => { open = r; });
  mockMeasure.now = async () => { asked++; await gate; return measurer(); };
  const started = home.start(0);
  await until(() => asked > 0);
  home.surround({ rows: 150 });
  open();
  await started;
  expect(home.places.map((p) => !!p.shown)).toEqual([true, true]);
  expect(home.places[0].shown!.h).toBeGreaterThanOrEqual(150);
  expect(home.readiness.map((r) => `${r.place} ${r.how}`)).toEqual(['world-today live', 'world-her prepared']);
  expect(problems).toEqual([]);
}));

it('goes on when the first cannot be drawn, and says so', () => setUp(async (home, problems) => {
  let calls = 0;
  mockMeasure.now = async () => { if (!calls++) throw new Error('no measure host'); return measurer(); };
  await home.start(0);
  expect(problems).toEqual(['world-today draw_failed']);
  // Whoever waits for all of them hears of it, also when they come later.
  const without: number[] = [];
  home.look(() => undefined, (i) => without.push(i));
  expect(without).toEqual([0]);
  expect(home.places[1].shown).toBeTruthy();
}));

it('answers a tap, and prepares a place all over again, for the test of the engine', () => setUp(async (home) => {
  await home.start(0);
  const before = home.places[0].shown;
  expect(await home.echo(0, 'drink')).toBeGreaterThan(0);
  await until(() => home.places[0].shown !== before);
  expect(await home.echo(1, 'water')).toBeNull();
  const her = home.places[1].shown!;
  expect(await home.rehearse(1, () => false)).not.toBeNull();
  expect(home.places[1].shown).not.toBe(her);
  expect(home.places[1].shown!.words).toEqual(her.words);
  expect(await home.rehearse(1, () => true)).toBeNull();
  // Somebody shows it: it is only there once its images are.
  const stop = home.places[1].watch();
  let there = false;
  const again = home.rehearse(1, () => false).then((ms) => { there = true; return ms; });
  await new Promise((r) => setTimeout(r, 400));
  expect(there).toBe(false);
  home.places[1].filledUp(home.places[1].version - 1);
  await new Promise((r) => setTimeout(r, 20));
  expect(there).toBe(false);
  home.places[1].filledUp(home.places[1].version);
  expect(await again).toBeGreaterThan(300);
  stop();
}));

it('gives every place its picture before it makes anything else for one', () => setUp(async (home) => {
  const stops = home.places.map((p) => p.watch());
  const looks = () => home.places.map((p) => p.looks.size);
  const seen: string[] = [];
  home.places.forEach((p, i) => p.subscribe(() => {
    if (p.shown) seen.push(`${i}: ${p.looks.size ? 'look' : 'picture'}`);
    p.filledUp(p.version);
  }));
  await home.start(0);
  expect(home.places.every((p) => p.shown)).toBe(true);
  await new Promise((r) => setTimeout(r, 200));
  expect(looks()).toEqual([0, 0]);
  // But a finger is answered already: every button has its shade.
  for (const { shown } of home.places) expect([...shown!.shades.keys()]).toEqual(shown!.controls.filter((c) => c.ours).map((c) => c.id));
  // Where she stands is known before there is a picture to stand in.
  expect(seen.slice(0, 2)).toEqual(['0: picture', '1: picture']);
  home.goOn();
  await until(() => looks().every((n) => n > 0));
  stops.forEach((stop) => stop());
}));
