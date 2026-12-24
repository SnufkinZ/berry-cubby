/** The water drop of the bar: two round drops and the water between them (design/motion.html). Pure worklets. */
import { clamp } from './springs';

export const DROP_R = 26;
/** Two drops farther apart than this, edge to edge, let go of each other. */
const REACH = 26;

export interface Drop { x1: number; r1: number; x2: number; r2: number }

/** The same water in two drops: the farther apart, the smaller, the tail most. */
export function dropAt(x1: number, x2: number): Drop {
  'worklet';
  const pull = clamp(Math.abs(x1 - x2) / 84, 0, 1);
  return { x1, r1: DROP_R * (1 - 0.17 * pull), x2, r2: DROP_R * (1 - 0.5 * pull) };
}

/** The water between the two, as an SVG path; empty when there is none. */
export function neck({ x1, r1, x2, r2 }: Drop, y: number): string {
  'worklet';
  const d = Math.abs(x2 - x1), gap = d - r1 - r2;
  if (d <= Math.abs(r1 - r2) + 0.5 || gap > REACH) return '';
  const P = Math.PI, v = 0.56 * (1 - 0.75 * clamp(gap / REACH, 0, 1)), a = x2 > x1 ? 0 : P;
  const over = d < r1 + r2;
  const u1 = over ? Math.acos((r1 * r1 + d * d - r2 * r2) / (2 * r1 * d)) : 0;
  const u2 = over ? Math.acos((r2 * r2 + d * d - r1 * r1) / (2 * r2 * d)) : 0;
  const most = Math.acos((r1 - r2) / d), t1 = u1 + (most - u1) * v, t2 = P - u2 - (P - u2 - most) * v;
  const on = (x: number, r: number, t: number) => [x + r * Math.cos(t), y + r * Math.sin(t)];
  const p1 = on(x1, r1, a + t1), p2 = on(x1, r1, a - t1), p3 = on(x2, r2, a + t2), p4 = on(x2, r2, a - t2);
  const k = Math.min(v * 2.4, Math.hypot(p1[0] - p3[0], p1[1] - p3[1]) / (r1 + r2)) * Math.min(1, (d * 2) / (r1 + r2));
  const pull = (q: number[], t: number, r: number) => [q[0] + r * k * Math.cos(t), q[1] + r * k * Math.sin(t)];
  const h1 = pull(p1, a + t1 - P / 2, r1), h2 = pull(p2, a - t1 + P / 2, r1);
  const h3 = pull(p3, a + t2 + P / 2, r2), h4 = pull(p4, a - t2 - P / 2, r2);
  return `M${p1}C${h1} ${h3} ${p3}L${p4}C${h4} ${h2} ${p2}Z`;
}

/** How much of the drop lies over an icon at `x`, 0 to 1. */
export function covered({ x1, r1, x2, r2 }: Drop, x: number): number {
  'worklet';
  return clamp(Math.max((r1 + 8 - Math.abs(x - x1)) / 22, (r2 + 8 - Math.abs(x - x2)) / 22), 0, 1);
}

/** How much of its height the drop has when it stands out of the bar: 1 in one piece, 0 with its ends an icon apart. */
export function rise({ x1, x2 }: Drop): number {
  'worklet';
  const k = 1 - clamp(Math.abs(x1 - x2) / 70, 0, 1);
  return k * k * (3 - 2 * k);
}
