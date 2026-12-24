/** Her home: its places are ready one after the other, whatever happens meanwhile (docs/ui/design_world_engine.md §5.1). */
import { DataStore } from '../../data/store';
import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { createEngine } from '../../engine/host/layer';
import { wasmCore } from '../../engine/__tests__/wasmCore';
import type { RoomPackage } from '../../engine/types';
import { RoomSession } from '../../render/session';
import type { Measurer } from '../../view/measure';
import type { Home as HomeClass, Rooms } from '../home';
import { rooms } from './rooms/generated';
import { arts, engine as drawing, measurer, startEngine } from './fixture';

jest.mock('@shopify/react-native-skia', () => jest.requireActual('./skia').realSkia());
jest.mock('react-native-reanimated', () => ({ useDerivedValue: jest.fn(), useSharedValue: jest.fn(), useAnimatedReaction: jest.fn() }));
jest.mock('../shelfFiles', () => ({ files: { there: false, names: () => [] } }));
const mockMeasure: { now: () => Promise<Measurer> } = { now: () => measurer() };
jest.mock('../../view/measure', () => ({ measurer: () => mockMeasure.now() }));
const mockListeners = new Set<(types: Set<string>) => void>();
const wrote = (...types: string[]) => mockListeners.forEach((changed) => changed(new Set(types)));
jest.mock('../../data/sqlite', () => ({ deviceStore: { listeners: mockListeners } }));
jest.setTimeout(60000);
beforeAll(startEngine);

const until = async (check: () => boolean) => {
  for (let i = 0; i < 500 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};
// Power saving throughout: what is tested is the order of things, and the light is slow without a graphics card.
const around = { saving: true, depth: false, rows: 140, chromeTop: 0, chromeBottom: 0 };
const packages = Object.fromEntries(Object.entries(rooms).map(([id, { artObjects: _a, ...pkg }]) => [id, pkg as RoomPackage]));

interface More { rooms: Rooms; sessions: Map<string, RoomSession>; waits: Set<string> }
async function setUp(act: (home: HomeClass, problems: string[], more: More) => Promise<void>) {
  const wasm = wasmCore(), db = testDatabase(), problems: string[] = [];
  const source = { readArt: (h: string) => arts.get(h) as never, resolve: (p: RoomPackage) => p, subscribe: () => () => undefined };
  const engine = createEngine(wasm.core, packages, undefined, new DataStore(() => db.connection), source);
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- it draws, so it comes after Skia
  const { Home } = require('../home') as typeof import('../home');
  const sessions = new Map<string, RoomSession>(), waits = new Set<string>();
  const rooms: Rooms = {
    pack: drawing.pack.CALM_CABIN, shader: drawing.pack.CALM_CABIN_SHADER, logic: engine, building: (room) => waits.has(room),
    packageOf: (room) => ({ pkg: packages[room], page: 'main' }), art: (_room, hash) => arts.get(hash) as never,
    open(room) {
      const session = new RoomSession();
      session.setProblemListener((p) => problems.push(`${room} ${p.code}`));
      session.open(engine, room);
      session.setPages([{ instance: 'p1', page: 'main', params: {} }]);
      sessions.set(room, session);
      home.live(room, { session, instance: 'p1' });
    },
  };
  const home: HomeClass = new Home(['world-today', 'world-her'], around, rooms);
  home.look((room, p) => problems.push(`${room} ${p.code}`), () => undefined);
  try {
    await act(home, problems, { rooms, sessions, waits });
  } finally {
    home.close();
    sessions.forEach((session) => session.close());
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

it('answers a tap, also one from before the room was open', () => setUp(async (home, _problems, { sessions }) => {
  await home.start(0);
  const before = home.places[0].shown;
  home.tap(0, 'drink', { x: 0, y: 0 });
  await until(() => home.places[0].shown !== before);
  // Nobody has been in her room yet: the tap opens it and is delivered then.
  expect(sessions.has('world-her')).toBe(false);
  const her = home.places[1].shown;
  home.tap(1, 'water', { x: 0, y: 0 });
  expect(sessions.has('world-her')).toBe(true);
  await until(() => home.places[1].shown !== her && [...home.places[1].shown!.nodes.values()].some((n) => n.artValue === 1));
}));

it('lets nobody come upon what a changed record may have outdated', () => setUp(async (home) => {
  const doubts: [number, boolean][] = [];
  await home.start(0);
  home.look(() => undefined, () => undefined, (i, on) => doubts.push([i, on]));
  // Whoever comes to look hears of every place how it is.
  expect(doubts.splice(0)).toEqual([[0, false], [1, false]]);
  wrote('task');
  // At once; it ends when the room has dealt with it, also when it says the same. Her room reads no tasks.
  expect(doubts).toEqual([[0, true]]);
  await until(() => doubts.length === 2);
  expect(doubts[1]).toEqual([0, false]);
}));

it('leaves a place alone that was not made from what changed', () => setUp(async (home, _problems, { rooms: { logic } }) => {
  await home.start(0);
  await Promise.all(home.places.map((p) => p.settled()));
  const doubts: [number, boolean][] = [], prepare = jest.spyOn(logic, 'prepare');
  home.look(() => undefined, () => undefined, (i, on) => doubts.push([i, on]));
  doubts.length = 0;
  const was = home.places.map(({ shown, version }) => ({ shown, version }));
  wrote('note', 'mood');
  await new Promise((r) => setTimeout(r, 200));
  expect(doubts).toEqual([]);
  expect(prepare).not.toHaveBeenCalled();
  // The very same, not made once more.
  expect(home.places.every((p, i) => p.shown === was[i].shown && p.version === was[i].version)).toBe(true);
}));

it('prepares a room nobody was in again when the day has changed', () => setUp(async (home) => {
  await home.start(0);
  const doubts: [number, boolean][] = [], clock = { now: Date.now() };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { appClock } = require('../../time/appClock') as typeof import('../../time/appClock');
  appClock.set(clock.now + 24 * 3600_000);
  home.look(() => undefined, () => undefined, (i, on) => { if (on) doubts.push([i, on]); });
  expect(doubts).toEqual([[1, true]]);
  appClock.set(clock.now);
}));

it('never shows the old page again when the new one cannot be made: it says that it cannot be shown', () => setUp(async (home, problems, { rooms: { logic } }) => {
  await home.start(0);
  const state: boolean[] = [], failed: number[] = [];
  home.look((room, p) => problems.push(`${room} ${p.code}`), (i) => failed.push(i), (i, on) => { state[i] = on; });
  // The live room says something new, and it cannot be drawn.
  const { shown } = home.places[0], broken = () => Promise.reject(new Error('no measure host'));
  mockMeasure.now = broken;
  home.tap(0, 'drink', { x: 0, y: 0 });
  await until(() => failed.includes(0));
  expect(home.places[0].shown).toBe(shown);
  expect(home.places[0].outdated).toBe(true);
  wrote('task');
  await new Promise((r) => setTimeout(r, 200));
  expect(state[0]).toBe(true);
  // Drawn after all: the picture is there again, and the live page can go.
  mockMeasure.now = () => measurer();
  home.tap(0, 'drink', { x: 0, y: 0 });
  await until(() => state[0] === false);
  expect(home.failures.size).toBe(0);
  expect(home.places[0].outdated).toBe(false);

  // The same for one that nobody was in, when its script fails.
  jest.spyOn(logic, 'prepare').mockResolvedValue({ ok: false, reason: 'error', detail: 'broken' });
  home.changed('world-her');
  await until(() => home.failures.has(1));
  expect(state[1]).toBe(true);
}));

it('keeps a picture that is right when only its next light fails', () => setUp(async (home) => {
  await home.start(0);
  await home.places[0].settled();
  mockMeasure.now = () => Promise.reject(new Error('no measure host'));
  home.places[0].surround({ hour: 3 });
  await new Promise((r) => setTimeout(r, 100));
  expect(home.places[0].outdated).toBe(false);
  expect(home.failures.size).toBe(0);
}));

it('waits for what the live room says when a page kept from before is opened again', () => setUp(async (home, _problems, { rooms, sessions }) => {
  await home.start(0);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Home } = require('../home') as typeof import('../home');
  const kept = new Map([['world-today', home.places[0]]]), before = home.places[0].shown;
  home.tap(0, 'drink', { x: 0, y: 0 });
  await until(() => home.places[0].shown !== before);
  // Its picture is of another time; the new page has the live room from the start.
  let open = () => undefined as void;
  const gate = new Promise<void>((r) => { open = r; });
  const page = new Home(['world-today'], around, rooms, kept);
  home.tap(0, 'drink', { x: 0, y: 0 });
  mockMeasure.now = async () => { await gate; return measurer(); };
  page.live('world-today', { session: sessions.get('world-today')!, instance: 'p1' });
  let ready = false;
  const started = page.start(0).then(() => { ready = true; });
  await new Promise((r) => setTimeout(r, 100));
  expect(ready).toBe(false);
  open();
  await started;
  expect(page.places[0].outdated).toBe(false);
  page.close();
}));

it('keeps the old page of a room she built in until the user has come to see it', () => setUp(async (home, _problems, { waits }) => {
  await home.start(0);
  const before = home.places[0].shown;
  waits.add('world-today');
  home.tap(0, 'drink', { x: 0, y: 0 });
  await new Promise((r) => setTimeout(r, 300));
  expect(home.places[0].shown).toBe(before);
  waits.clear();
  home.again('world-today');
  await until(() => home.places[0].shown !== before);
}));
