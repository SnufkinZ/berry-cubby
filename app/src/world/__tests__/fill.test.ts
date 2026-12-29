/** What is begun for a place gets finished, whatever comes meanwhile (docs/ui/design_world_engine.md §5.2). */
import type { SkPicture } from '@shopify/react-native-skia';
import type { SharedValue } from 'react-native-reanimated';
import type { Cast } from '../cast';
import { emptyPlace, fillPlace, nothingFilled, showStill, type Apart, type Filled, type Looks, type Still, type Wanted } from '../fill';
import type { Rect } from '../painter';
import { noPours } from '../pour';
import { picturesDropped } from '../products';
import type { Stage } from '../stage';

const mockLog = { casts: 0, strips: 0, images: 0, took: () => undefined as void };
jest.mock('../offscreen', () => ({ STRIPS: true, offscreen: () => ({
  surface: { flush: () => undefined, getCanvas: () => ({ drawImageOptions: (image: { gone?: true }) => { if (image.gone) throw new Error('used twice'); mockLog.strips++; mockLog.took(); } }) },
  image: () => ({ id: ++mockLog.images, width: () => 1, height: () => 1, dispose() { (this as { gone?: true }).gone = true; } }), done: () => undefined }) }));
jest.mock('@shopify/react-native-skia', () => ({ Skia: { Paint: () => ({}), XYWHRect: () => ({}) }, FilterMode: {}, MipmapMode: {} }));
jest.mock('react-native-reanimated', () => ({ useSharedValue: jest.fn() }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (f: (...a: unknown[]) => void, ...a: unknown[]) => f(...a) }));

const value = <T,>(v: T) => { const o = { value: v, get: () => o.value, set: (n: T) => { o.value = n; } }; return o as unknown as SharedValue<T>; };
const picture = {} as SkPicture, B = 3, px = 8, w = 133, h = 290;
const cast = (at: Rect, rows = 15): Cast => ({ id: ++mockLog.casts, at, px, strips: Array.from({ length: Math.ceil(at.h / rows) }, (_, i) => ({ y: i * rows, rows, image: { dispose() { (this as { gone?: true }).gone = true; } } as never })) });
/** As large as a phone's screen. */
const whole = (key: number, version: number, more: Partial<Wanted> = {}): Wanted => ({ key, version, whole: false, picture, w, h, B, cast: cast({ x: 0, y: 0, w, h }), looks: [], depth: null, ...more });
const look = (id: string) => ({ id, stamp: id, cast: cast({ x: 0, y: 0, w: 60, h: 20 }), area: { x: 0, y: 0, w: 60, h: 20 }, shade: null, shadeAt: null, offset: { x: 0, y: 1 } });
const layers = (stamp: string) => ({ stamp, near: { bare: cast({ x: 0, y: 0, w: 60, h: 60 }), things: cast({ x: 0, y: 0, w: 60, h: 60 }) },
  far: { holes: {} as never, panes: cast({ x: 0, y: 0, w: 40, h: 30 }), views: [cast({ x: 0, y: 0, w: 40, h: 30 })] } });

function setUp(moving: boolean, goal = 0) {
  let now = 1000, frames: ((at: number) => void)[] = [];
  jest.spyOn(performance, 'now').mockImplementation(() => now);
  global.requestAnimationFrame = ((f: (at: number) => void) => frames.push(f)) as unknown as typeof requestAnimationFrame;
  mockLog.strips = mockLog.images = 0;
  // A strip takes a millisecond.
  mockLog.took = () => { now += 1; };
  const s = { goal: value(goal), at: value(goal), own: value({ cam: { x: 0, v: 0, to: 0 }, held: moving, finger: null, answers: null }) } as unknown as Stage;
  const pours = value(noPours()), filled = value<Filled>(nothingFilled());
  const still = value<Still | null>(null), looks = value<Looks>({}), apart = value<Apart | null>(null), ready = value(1);
  const arrived: number[] = [], finished: number[] = [], start = now;
  /** Puts the text there at once, as the view does a moment later, and shows the picture with it. */
  const arrive = (key: number) => {
    arrived.push(key);
    showStill(filled, still, looks, apart, key);
  };
  return {
    want: (wanted: Wanted) => fillPlace(s, pours, 1, filled, still, looks, apart, ready, wanted, arrive, (v) => void finished.push(v)),
    /** Frames of a screen of 120 until `ms` since the start. */
    until(ms: number) { while (now - start < ms) { now += 1000 / 120; const due = frames; frames = []; due.forEach((f) => f(now)); } },
    empty: () => emptyPlace(filled, still, looks, apart, value(1)),
    time: () => now - start, f: () => filled.get(), arrived, finished, apart, looks,
  };
}

it('goes on with a picture while pressed looks and layers for it come in', () => {
  const t = setUp(false);
  t.want(whole(1, 1));
  // One after the other, faster than the picture is filled.
  for (let i = 1; i <= 6; i++) { t.until(i * 40); t.want(whole(1, 1 + i, { looks: Array.from({ length: i }, (_, k) => look('c' + k)) })); }
  t.until(330);
  expect(t.arrived).toEqual([1]);
  // Nothing was begun again.
  expect(picturesDropped()).toBe(0);
  t.until(1000);
  t.want(whole(1, 8, { looks: Array.from({ length: 6 }, (_, k) => look('c' + k)), depth: layers('d') }));
  t.until(2000);
  expect(Object.keys(t.looks.get())).toHaveLength(6);
  expect(t.apart.get()?.stamp).toBe('d');
  expect(t.finished.at(-1)).toBe(8);
  expect(mockLog.strips).toBe(20 + 6 * 2 + 4 + 4 + 2 + 2);
});

it('finishes a picture while the user swipes on and on', () => {
  const t = setUp(true);
  t.want(whole(1, 1));
  for (let i = 1; i <= 6; i++) { t.until(300 * i); t.want(whole(1, 1 + i, { looks: [look('c' + i)] })); }
  // It stands back for a second, and then takes less than another.
  t.until(1000 + 700);
  expect(t.arrived).toEqual([1]);
});

it('gets a picture done although each is outdated before it could be filled', () => {
  const t = setUp(true);
  let last = 0;
  // A new one every 300 ms: at the usual pace none would ever be finished.
  for (let i = 0; i < 20; i++) { t.until(300 * i); t.want(whole(i + 1, i + 1)); last = i + 1; }
  t.until(6000);
  expect(t.arrived.length).toBeGreaterThan(3);
  expect(t.arrived.at(-1)).toBeGreaterThan(last - 5);
});

it('says that it is finished only when everything is, and for the latest state', () => {
  const t = setUp(false);
  t.want(whole(1, 1));
  t.until(20);
  expect(t.finished).toEqual([]);
  t.want(whole(2, 2, { looks: [look('a')], depth: layers('d') }));
  t.until(1500);
  expect(t.finished).toEqual([2]);
  expect(t.f().still?.key).toBe(2);
});

it('gives a control its shade together with the picture, and keeps it until its pressed picture is there', () => {
  const t = setUp(false), shade = {} as never, at = { x: 0, y: 0, w: 60, h: 20 };
  const dark = { ...look('a'), stamp: 'shade a', cast: null, shade, shadeAt: at };
  t.want(whole(1, 1, { looks: [dark] }));
  t.until(400);
  expect(t.arrived).toEqual([1]);
  expect(t.looks.get().a).toMatchObject({ shade, image: null });
  t.want(whole(1, 2, { looks: [{ ...look('a'), shade, shadeAt: at }] }));
  // Not for a moment without an answer.
  expect(t.looks.get().a).toMatchObject({ shade, image: null, offset: { x: 0, y: 0 } });
  t.until(800);
  expect(t.looks.get().a).toMatchObject({ shade, stamp: 'a', image: expect.anything() });
  // Another picture, whose own look is not made yet.
  t.want(whole(2, 3, { looks: [dark] }));
  t.until(1200);
  expect(t.arrived).toEqual([1, 2]);
  expect(t.looks.get().a).toMatchObject({ shade, image: null });
});

it('lets go of every image nobody shows any more, and of strips nobody will put together', () => {
  const t = setUp(false), gone = (c: Cast | null) => c!.strips.every(({ image }) => (image as { gone?: true }).gone);
  t.want(whole(1, 1, { looks: [look('a')] }));
  t.until(400);
  const old = t.looks.get().a.image as { gone?: true };
  expect(old).toMatchObject({ id: expect.anything() });
  expect(old.gone).toBeUndefined();
  // The same control looks another way now: what it looked like before goes when the new look is there, not when somebody collects it.
  t.want(whole(1, 2, { looks: [{ ...look('a'), stamp: 'a2' }] }));
  t.until(800);
  expect(t.looks.get().a.stamp).toBe('a2');
  expect(old.gone).toBe(true);
  // Two more pictures, of which the first is outdated before anyone began with it.
  const first = whole(2, 3), second = whole(3, 4);
  t.want(first);
  t.want(second);
  expect([gone(first.cast), gone(second.cast)]).toEqual([true, false]);
  // Made once more although it is there already.
  t.until(1300);
  const again = whole(3, 5);
  t.want(again);
  expect(gone(again.cast)).toBe(true);
  // Nobody shows the place any more.
  const { image } = t.f().still as unknown as { image: { gone?: true } };
  t.empty();
  expect(image.gone).toBe(true);
  expect([t.f().still, t.looks.get(), t.f().owed]).toEqual([null, {}, {}]);
});
