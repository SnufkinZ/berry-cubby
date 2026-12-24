import { landing, dropUnder, rubber } from '../camera';
import { covered, dropAt, neck, rise } from '../drop';
import { spring, step } from '../springs';

const settle = (s: ReturnType<typeof spring>, frames = 400) => {
  let n = 0;
  while (step(s, 1 / 60) && n < frames) n++;
  return n;
};

it('comes to rest exactly at its goal, without overshoot, and keeps its speed for a new one', () => {
  const s = spring(0, 0.42);
  s.to = 1;
  let furthest = 0;
  for (let i = 0; i < 10; i++) { step(s, 1 / 60); furthest = Math.max(furthest, s.x); }
  const { v, x } = s;
  expect(v).toBeGreaterThan(0.5);
  s.to = 0;
  step(s, 1 / 60);
  // It turns round from where it is and is not stopped first: no jump in place or speed.
  expect(Math.abs(s.x - x)).toBeLessThan(0.04);
  expect(s.v).toBeLessThan(v);
  settle(s);
  expect(s).toMatchObject({ x: 0, v: 0 });
  s.to = 1;
  for (let i = 0; i < 400; i++) { step(s, 1 / 60); furthest = Math.max(furthest, s.x); }
  expect(furthest).toBeLessThanOrEqual(1.0001);
  expect(s.x).toBe(1);
});

it('takes a stalled frame as a short one, and any frame rate to the same place', () => {
  const s = spring(0, 0.42);
  s.to = 1;
  step(s, 3);
  expect(s.x).toBeLessThan(0.4);
  const at = (fps: number) => {
    const c = spring(0, 0.42);
    c.to = 1;
    for (let i = 0; i < fps / 5; i++) step(c, 1 / fps);
    return c.x;
  };
  expect(Math.abs(at(120) - at(60))).toBeLessThan(0.03);
});

it('lands at the nearer place, or onward when flicked, and never outside', () => {
  expect(landing(0.4, 0, 2)).toBe(0);
  expect(landing(0.6, 0, 2)).toBe(1);
  expect(landing(0.2, 3, 2)).toBe(1);
  expect(landing(1.8, -3, 2)).toBe(1);
  expect(landing(2.2, 9, 2)).toBe(2);
  expect(rubber(-0.5, 2)).toBeCloseTo(-0.15);
  expect(rubber(2.5, 2)).toBeCloseTo(2.15);
});

it('stretches the drop between two places and is whole at each', () => {
  expect(dropUnder(1, false)).toEqual([1, 1]);
  const [head, tail] = dropUnder(0.5, false);
  expect(head).toBeGreaterThan(0.8);
  expect(tail).toBeLessThan(0.2);
  expect(dropUnder(0.5, true)).toEqual([tail, head]);
});

it('joins two near drops with water, and lets go of far ones', () => {
  expect(neck(dropAt(100, 100), 32)).toBe('');
  expect(neck(dropAt(100, 260), 32)).toBe('');
  for (let x = 101; x < 180; x++) {
    for (const path of [neck(dropAt(100, x), 32), neck(dropAt(x, 100), 32)]) expect(path).not.toMatch(/NaN|Infinity/);
  }
  expect(neck(dropAt(100, 140), 32)).toMatch(/^M.*Z$/);
  expect(covered(dropAt(100, 100), 100)).toBe(1);
  expect(covered(dropAt(100, 100), 200)).toBe(0);
});

it('lets the drop dive to travel and come up where it arrives', () => {
  expect(rise(dropAt(100, 100))).toBe(1);
  let last = 1;
  for (let x = 100; x <= 200; x += 5) {
    const now = rise(dropAt(x, 100));
    expect(now).toBeLessThanOrEqual(last);
    last = now;
  }
  expect(last).toBe(0);
});
