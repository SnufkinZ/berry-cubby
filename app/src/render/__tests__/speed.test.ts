import { countFrame, noFrames, reportOf, speed, spread } from '../speed';

let clock = 0;
let n = 0;
/** A place no test has been to. */
const fresh = () => `room${n++}/`;
beforeEach(() => {
  speed.stop(noFrames());
  speed.drawWith(null);
  clock = 1_000;
  jest.spyOn(performance, 'now').mockImplementation(() => clock);
  jest.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1 as never);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const after = (ms: number) => { clock += ms; };
const finish = () => reportOf([speed.stop(noFrames())!]);

it('keeps nothing while no test runs', () => {
  speed.pressed();
  speed.leaving('dock', 'a/');
  expect(speed.time('scene', () => 7)).toBe(7);
  speed.arrived('a/', clock);
  expect(speed.stop(noFrames())).toBeNull();
});

it('measures a press from the touch itself, with the work done for it and no other', () => {
  speed.start();
  speed.count('scenes', 5); // before the press
  after(100);
  speed.pressed(1_080); // heard 20 ms late
  speed.time('scene', () => { speed.count('scenes', 1); after(30); });
  speed.time('tiles', () => { speed.count('checked', 12); speed.count('rebuilt', 2); after(50); });
  speed.pressShown(speed.thisPress());
  speed.pressOver();
  const report = finish();
  expect(report.waits.press).toMatchObject({ ready: { count: 1, median: 100 }, missed: { count: 0 } });
  expect(report.pressMs.median).toBe(80);
  expect(report.pressCounts).toEqual({ scenes: 1, checked: 12, rebuilt: 2, lights: 0 });
  expect(report.stages.tiles!.median).toBe(50);
});

it('does not take the look of an earlier press for that of the next', () => {
  speed.start();
  speed.pressed();
  const first = speed.thisPress();
  after(20);
  speed.pressOver();
  speed.pressed();
  after(5);
  speed.pressShown(first);
  after(95);
  speed.pressShown(speed.thisPress());
  expect(finish().waits.press).toMatchObject({ ready: { count: 1, median: 100 }, missed: { count: 1, max: 20 } });
});

it('leaves out a press that became a scroll', () => {
  speed.start();
  speed.pressed();
  speed.pressOver(true);
  expect(finish().waits.press).toBeUndefined();
});

it('gives each page its own wait when the user switches on before the first is there', () => {
  const [a, b] = [fresh(), fresh()];
  speed.start();
  speed.leaving('dock', a);
  after(50);
  const mountedA = clock;
  after(50);
  speed.leaving('dock', b);
  after(10);
  speed.arrived(a, mountedA);
  after(290);
  speed.arrived(b, clock);
  expect(finish().waits.first).toMatchObject({ ready: { count: 1, median: 300 }, missed: { count: 1, max: 100 } });
});

it('does not take content of an earlier visit for that of a new one', () => {
  const a = fresh();
  speed.start();
  const old = clock;
  after(10);
  speed.leaving('dock', a);
  after(5);
  speed.arrived(a, old);
  after(195);
  speed.arrived(a, clock);
  expect(finish().waits.first!.ready.median).toBe(200);
});

it('tells the first switch to a page from a later one', () => {
  const a = fresh();
  speed.start();
  for (const ms of [500, 80]) {
    speed.leaving('dock', a);
    speed.open([a]);
    after(ms);
    speed.arrived(a, clock);
    speed.open(['elsewhere/']);
  }
  const { waits } = finish();
  expect(waits.first!.ready).toMatchObject({ count: 1, median: 500 });
  expect(waits.again!.ready).toMatchObject({ count: 1, median: 80 });
});

it('measures from the tap that opened a page, and from no old tap; and how long it stood empty', () => {
  speed.start();
  speed.tapped();
  after(40);
  speed.leaving('sheet', 's/');
  after(50);
  speed.open(['a/', 's/']);
  after(150);
  speed.arrived('s/', clock);
  speed.arrived('s/', clock); // nothing is under way
  speed.tapped();
  after(9_000);
  speed.leaving('page', 'p/');
  after(60);
  speed.arrived('p/', clock);
  const { waits } = finish();
  expect(waits.sheet).toMatchObject({ ready: { count: 1, median: 240 }, blank: { median: 150 } });
  expect(waits.page!.ready).toMatchObject({ count: 1, median: 60 });
});

it('counts a page left by the native back gesture before it showed anything', () => {
  speed.start();
  speed.leaving('page', 'a/p');
  speed.open(['a/']); // the push is not done yet
  after(30);
  speed.open(['a/', 'a/p']);
  after(300);
  speed.open(['a/']);
  after(1_000);
  expect(finish().waits.page).toMatchObject({ ready: { count: 0 }, missed: { count: 1, max: 330 } });
});

it('counts what is still waited for at the end', () => {
  speed.start();
  speed.leaving('page', 'a/p');
  after(700);
  expect(finish().waits.page).toMatchObject({ ready: { count: 0 }, missed: { count: 1, max: 700 } });
});

it('gives up a wait after a time, and goes on at once when it ends', async () => {
  jest.useFakeTimers();
  jest.spyOn(performance, 'now').mockImplementation(() => clock);
  speed.start();
  speed.leaving('page', 'a/p');
  const slow = speed.settled(5_000);
  after(5_000);
  await jest.advanceTimersByTimeAsync(5_000);
  await slow;
  speed.leaving('page', 'a/q');
  const quick = speed.settled(5_000);
  speed.arrived('a/q', clock);
  await quick;
  expect(finish().waits.page).toMatchObject({ ready: { count: 1 }, missed: { count: 1, max: 5_000 } });
});

it('keeps apart when a frame is ready and when it is drawn', () => {
  let drawn: (at: number) => void = () => undefined;
  speed.drawWith((done) => { drawn = done; });
  speed.start();
  speed.leaving('page', 'a/p');
  after(100);
  speed.arrived('a/p', clock);
  after(60);
  drawn(clock - 20);
  expect(finish().waits.page).toMatchObject({ ready: { median: 100 }, drawn: { median: 140 } });
});

it('falls back to the moment it heard of a touch timed by another clock', () => {
  speed.start();
  speed.pressed(1.7e12);
  after(10);
  speed.pressShown(speed.thisPress());
  expect(finish().waits.press!.ready.median).toBe(10);
});

it('sorts frames into on time, late and frozen, leaves out the background, and adds runs up', () => {
  const frames = [16, 40, 150, 60_000].reduce(countFrame, noFrames());
  expect(frames).toEqual({ count: 3, late: 2, frozen: 1, longest: 150 });
  expect(spread([5, 1, 3, 2, 4])).toEqual({ count: 5, median: 3, p95: 5, max: 5 });
  const runs = [10, 30].map((ms) => {
    speed.start();
    speed.time('scene', () => after(ms));
    return speed.stop(frames)!;
  });
  expect(reportOf(runs)).toMatchObject({ stages: { scene: { count: 2, max: 30 } }, ui: { count: 6, longest: 150 } });
});
