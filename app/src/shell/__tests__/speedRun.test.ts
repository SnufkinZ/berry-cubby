import { Keyboard } from 'react-native';

import { noFrames, speed } from '../../render/speed';
import { roomRoot, type Entry } from '../navigation';
import { placeOf } from '../routes';
import { cancelStandard, lastResult, runStandard, standardRunning, startStandard, startUse, stopUse } from '../speedRun';
import { tested, type TestedHome } from '../tested';

const mockChecks = { moving: jest.fn(), opened: jest.fn(), memory: jest.fn(), use: jest.fn() };
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../config', () => ({ MAX_DOCK_SLOTS: 4, WORLD: { home: 'today', dock: [], rooms: { today: { pages: ['main', 'add'] }, me: { pages: ['main'] } } } }));
jest.mock('../../world/check', () => ({
  checkMoving: (...a: unknown[]) => mockChecks.moving(...a), checkOpened: (...a: unknown[]) => mockChecks.opened(...a),
  memoryNow: () => mockChecks.memory(), recordUse: (...a: unknown[]) => mockChecks.use(...a),
}));

const homeOf = () => ({ home: { places: [{ id: 'today' }, { id: 'me' }] }, stage: {}, view: { top: 60, bottom: 700 }, saving: false, start: () => null }) as unknown as TestedHome;

/** An app whose pages are there 20 ms after they are asked for, and a home that takes 100 ms to open anew. */
function app(unread = false) {
  let stack: Entry[] = [roomRoot('today'), { kind: 'screen', name: 'feel' }];
  const visits: string[] = [], reopened: boolean[] = [];
  const show = (next: Entry[]) => {
    stack = next;
    const place = placeOf(next.at(-1)!);
    speed.open(next.map(placeOf));
    setTimeout(() => speed.arrived(place, performance.now()), 20);
  };
  tested.home = homeOf();
  tested.reopen = (kept) => {
    reopened.push(kept);
    tested.home = null;
    setTimeout(() => { tested.home = homeOf(); }, 100);
  };
  const field = { focus: jest.fn(), blur: jest.fn(), measureInWindow: (done: (...at: number[]) => void) => done(0, 440, 300, 44) };
  tested.field = field as unknown as typeof tested.field;
  return {
    visits, reopened, field, top: () => stack.at(-1)!,
    driver: {
      uiFrames: noFrames,
      shell: () => ({
        onBase: stack.length === 1, unread, top: { entry: stack.at(-1)! },
        dockTap: (target: string) => {
          visits.push(target);
          stack = [target === 'chat' ? { kind: 'chat' } : roomRoot(target)];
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

let heard: ((e: unknown) => void) | null = null;
beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((_: string, listener: (e: unknown) => void) => {
    heard = listener;
    return { remove: () => { heard = null; } };
  }) as never);
  mockChecks.moving.mockReset().mockResolvedValue({ landed: true });
  mockChecks.opened.mockReset().mockImplementation(async () => ({ wait: 700 }));
  mockChecks.memory.mockReset().mockResolvedValueOnce(300).mockResolvedValue(310);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('measures the real home from end to end, opens it anew twice, and comes back', async () => {
  const a = app();
  a.field.focus.mockImplementation(() => void setTimeout(() => heard?.({ endCoordinates: { screenY: 500 } }), 120));
  const first = tested.home!;
  startStandard();
  const done = runStandard(a.driver);
  await jest.advanceTimersByTimeAsync(60_000);
  await done;
  const result = lastResult();
  if (result?.kind !== 'standard') throw new Error('no result');
  expect(result.pages.waits.sheet).toMatchObject({ ready: { count: 3 }, missed: { count: 0 } });
  expect(result).toMatchObject({ rooms: 2, skippedChat: false, moving: { landed: true }, keyboard: { above: 16 }, memory: { before: 300, after: 310 } });
  // The rooms of the user, Chat with them.
  expect(mockChecks.moving.mock.calls[0].slice(0, 4)).toEqual([first.stage, first.home, first.view, 3]);
  // From nothing first; in the end it stands as always, with what it keeps.
  expect(a.reopened).toEqual([false, true]);
  expect(mockChecks.opened.mock.calls[1][1]).toBe(tested.home!.home);
  expect(a.field.blur).toHaveBeenCalled();
  expect(a.top()).toEqual({ kind: 'screen', name: 'feel' });
  expect(standardRunning()).toBe(false);
});

it('stays out of Chat while something there is unread', async () => {
  const a = app(true);
  startStandard();
  const done = runStandard(a.driver);
  await jest.advanceTimersByTimeAsync(60_000);
  await done;
  expect(a.visits).not.toContain('chat');
  expect(a.field.focus).not.toHaveBeenCalled();
  expect(mockChecks.moving.mock.calls[0][3]).toBe(2);
  expect(lastResult()).toMatchObject({ skippedChat: true, keyboard: null });
});

it('stops when told to, and leaves her home as it was', async () => {
  const a = app(true), before = lastResult();
  mockChecks.opened.mockImplementation(async (_s, _h, stopped: () => boolean) => {
    cancelStandard();
    return stopped() ? null : {};
  });
  startStandard();
  const done = runStandard(a.driver);
  await jest.advanceTimersByTimeAsync(60_000);
  await done;
  expect(a.reopened).toEqual([false, true]);
  expect(lastResult()).toBe(before);
  expect(a.top()).toEqual({ kind: 'screen', name: 'feel' });
  expect(speed.on()).toBe(false);
  expect(standardRunning()).toBe(false);
});

it('counts what the user does by themselves in her home', async () => {
  app();
  const used = { blank: 0 };
  mockChecks.use.mockResolvedValue(async () => used);
  startUse();
  expect(speed.on()).toBe(true);
  await stopUse(noFrames());
  expect(mockChecks.use).toHaveBeenCalledWith(tested.home!.stage);
  expect(lastResult()).toMatchObject({ kind: 'free', used });
  expect(speed.on()).toBe(false);
});
