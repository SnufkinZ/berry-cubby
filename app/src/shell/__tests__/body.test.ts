import { atPointer, bodyBox, RoomBodies, stepBody, type Band } from '../body';

const start = { edge: 'end', at: 0.55 } as const;
const middle = { x: 0.5, y: 0.5 };
const band: Band = { width: 390, top: 75, bottom: 544, rtl: false };

it('keeps each room independent, delivers user events once, and only an explicit pin blocks either mover', () => {
  const body = new RoomBodies(() => start);
  const event = jest.fn();
  const stop = body.onEvent(event);
  const notified = jest.fn();
  body.subscribe(notified);
  body.drag('today', middle);
  expect(body.move('today', start)).toBe(true);
  body.pin('today', true);
  body.pin('today', true);
  body.drag('today', middle);
  expect(body.move('today', middle)).toBe(false);
  expect(body.state('today')).toEqual({ placement: start, pinned: true, movedBy: 'her' });
  expect(body.state('other')).toEqual({ placement: start, pinned: false, movedBy: 'default' });
  body.pin('today', false);
  expect(event.mock.calls.flat()).toEqual([
    { kind: 'dragged', room: 'today', to: middle }, { kind: 'pinned', room: 'today' }, { kind: 'unpinned', room: 'today' },
  ]);
  expect(notified).toHaveBeenCalledTimes(4);
  stop();
  body.drag('today', middle);
  expect(event).toHaveBeenCalledTimes(3);
});

it('limits only her accepted moves per room for exactly ten seconds', () => {
  let now = 0;
  const body = new RoomBodies(() => start, () => now);
  expect(body.move('a', { x: NaN, y: 0.5 })).toBe(false);
  expect(body.move('a', middle)).toBe(true);
  body.drag('a', start);
  now = 9999;
  expect(body.move('a', middle)).toBe(false);
  expect(body.move('b', middle)).toBe(true);
  now++;
  expect(body.move('a', middle)).toBe(true);
});

it.each([false, true])('snaps at 24, centres standing bodies and keeps the full box inside the safe band (rtl=%s)', rtl => {
  const bounds = { ...band, rtl };
  expect(atPointer({ x: 24, y: -30 }, bounds, true)).toEqual({ edge: rtl ? 'end' : 'start', at: 0 });
  expect(atPointer({ x: 25, y: 250 }, bounds, true)).toHaveProperty('x');
  const end = atPointer({ x: 388, y: 900 }, bounds, true);
  expect(bodyBox(end, bounds)).toEqual({ left: 346, top: 448, width: 44, height: 96 });
  const p = atPointer({ x: 140, y: 325 }, bounds, false);
  const box = bodyBox(p, bounds);
  expect(box.left + 32).toBeCloseTo(140);
  expect(box.top + 32).toBeCloseTo(325);
  expect(bodyBox(atPointer({ x: 190, y: 0 }, bounds, true), bounds).top).toBe(band.top);
  expect(bodyBox(atPointer({ x: 190, y: 999 }, bounds, true), bounds).top + 64).toBe(band.bottom);
});

it('keeps the height when changing edges and clamps accessible up/down moves', () => {
  expect(stepBody(middle, 'end')).toEqual({ edge: 'end', at: 0.5 });
  expect(stepBody({ edge: 'end', at: 0.96 }, 'down')).toEqual({ edge: 'end', at: 1 });
  expect(stepBody({ x: 0.7, y: 0.02 }, 'up')).toEqual({ x: 0.7, y: 0 });
});
