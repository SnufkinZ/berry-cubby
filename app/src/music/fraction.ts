/** Exact time in a score (docs/design_music.md §4.1): fractions, never floats. */
export interface Fraction {
  n: number;
  d: number;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));

export function frac(n: number, d = 1): Fraction {
  if (!d) throw new Error('A fraction cannot have a zero denominator.');
  const g = gcd(n, d) || 1;
  const s = d < 0 ? -1 : 1;
  return { n: (s * n) / g, d: (s * d) / g };
}
export const ZERO = frac(0);
export const add = (a: Fraction, b: Fraction) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Fraction, b: Fraction) => frac(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Fraction, b: Fraction) => frac(a.n * b.n, a.d * b.d);
export const div = (a: Fraction, b: Fraction) => frac(a.n * b.d, a.d * b.n);
export const cmp = (a: Fraction, b: Fraction) => a.n * b.d - b.n * a.d;
export const eq = (a: Fraction, b: Fraction) => cmp(a, b) === 0;
export const lt = (a: Fraction, b: Fraction) => cmp(a, b) < 0;
export const min = (a: Fraction, b: Fraction) => (lt(a, b) ? a : b);
export const max = (a: Fraction, b: Fraction) => (lt(a, b) ? b : a);
export const num = (a: Fraction) => a.n / a.d;
export const isPowerOfTwo = (n: number) => n > 0 && (n & (n - 1)) === 0;

/** `"3/2"`, `"6"`, `"1/4"`: a length or a time as she writes it. */
export function parseFraction(text: string): Fraction | null {
  const m = /^\s*(\d+)(?:\s*\/\s*(\d+))?\s*$/.exec(text);
  if (!m) return null;
  const d = m[2] === undefined ? 1 : Number(m[2]);
  return d ? frac(Number(m[1]), d) : null;
}

/** A length in units of L as ABC writes it after a note: "", "2", "/2", "3/2". */
export function lengthText(units: Fraction): string {
  if (units.d === 1) return units.n === 1 ? '' : String(units.n);
  return (units.n === 1 ? '' : String(units.n)) + (units.d === 2 && units.n === 1 ? '/' : '/' + units.d);
}
