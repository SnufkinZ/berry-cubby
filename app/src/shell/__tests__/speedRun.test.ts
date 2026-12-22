import { getRoomSurface, setRoomSurface, type Surface } from '../../render/blocks/surface';
import { noFrames, speed } from '../../render/speed';
import { roomRoot, type Entry } from '../navigation';
import { placeOf } from '../routes';
import { cancelStandard, lastResult, runStandard, standardRunning, startStandard } from '../speedRun';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../config', () => ({ MAX_DOCK_SLOTS: 4, WORLD: { home: 'today', dock: [], rooms: { today: { pages: ['main', 'add'] }, me: { pages: ['main'] } } } }));
jest.mock('../registry', () => ({ dockSlots: () => [{ room: 'today' }, { room: 'me' }] }));

/** An app of rooms that are there 20 ms after they are asked for. */
function app(unread = false) {
  let stack: Entry[] = [roomRoot('today'), { kind: 'screen', name: 'feel' }];
  const visits: { place: string; surface: Surface }[] = [];
  const show = (next: Entry[]) => {
    stack = next;
    const place = placeOf(next.at(-1)!);
    speed.open(next.map(placeOf));
    setTimeout(() => speed.arrived(place, performance.now()), 20);
  };
  const press = { down: jest.fn(() => { setTimeout(() => speed.pressShown(speed.thisPress()), 5); return true; }), up: jest.fn() };
  speed.offerPress('today/', press);
  return {
    visits, press, top: () => stack.at(-1)!,
    driver: {
      uiFrames: noFrames,
      shell: () => ({
        onBase: stack.length === 1, unread, top: { entry: stack.at(-1)! },
        dockTap: (target: string) => {
          const entry: Entry = target === 'chat' ? { kind: 'chat' } : roomRoot(target);
          visits.push({ place: target, surface: getRoomSurface() });
          speed.leaving('dock', placeOf(entry));
          show([entry]);
        },
        back: () => { stack = stack.slice(0, -1); },
      }),
      router: {
        canDismiss: () => stack.length > 1,
        dismissAll: () => { stack = stack.slice(0, 1); },
        push: (href: never) => {
          const { pathname } = href as { pathname: string };
          show([...stack, pathname === '/feel' ? { kind: 'screen', name: 'feel' } : { kind: 'room', room: 'today', page: 'add', params: {}, sheet: true }]);
        },
      },
    },
  };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('does the same on both canvases, comes back, and leaves the canvas as it was', async () => {
  setRoomSurface('SurfaceView');
  const a = app();
  startStandard();
  const done = runStandard(a.driver);
  await jest.advanceTimersByTimeAsync(200_000);
  await done;
  const result = lastResult();
  if (result?.kind !== 'standard') throw new Error('no result');
  expect(result.a.waits.again!.ready.count).toBe(result.b.waits.again!.ready.count);
  expect(result.a.waits.press!.ready.count).toBe(10);
  expect(result.b.waits.sheet).toMatchObject({ ready: { count: 4 }, missed: { count: 0 } });
  const order = a.visits.map((v) => v.surface).filter((s, i, all) => s !== all[i - 1]);
  expect(order).toEqual(['SurfaceView', 'TextureView', 'SurfaceView']);
  expect(a.press.up).toHaveBeenCalledTimes(25);
  expect(a.top()).toEqual({ kind: 'screen', name: 'feel' });
  expect(getRoomSurface()).toBe('SurfaceView');
  expect(standardRunning()).toBe(false);
});

it('stays out of Chat while something there is unread, and stops when told to', async () => {
  const a = app(true);
  startStandard();
  const done = runStandard(a.driver);
  await jest.advanceTimersByTimeAsync(3_000);
  cancelStandard();
  await jest.advanceTimersByTimeAsync(10_000);
  await done;
  expect(a.visits.length).toBeGreaterThan(0);
  expect(a.visits.some((v) => v.place === 'chat')).toBe(false);
  expect(a.top()).toEqual({ kind: 'screen', name: 'feel' });
  expect(speed.on()).toBe(false);
  expect(standardRunning()).toBe(false);
});
