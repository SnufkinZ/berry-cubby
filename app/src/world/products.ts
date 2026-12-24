/**
 * Products and what they depend on (docs/ui/design_world_engine.md §4.3). A
 * product runs only when one of the inputs it is given has changed, and keeps
 * its old result when the new one is equal, so what depends on it does not run.
 */
export interface Tally { ran: number; reused: number; ms: number }
/** Work that holds a thread in one go: how often, the longest, and how often longer than `SLICE_MS`. */
export interface Lump { count: number; longest: number; over: number }
/** What one piece of preparing may take (§5.2). */
export const SLICE_MS = 4;

const total = new Map<string, Tally>();
/** What every product has done since the app started, by name. */
export const tallies = (): ReadonlyMap<string, Tally> => new Map([...total].map(([name, t]) => [name, { ...t }]));
/** How many products have run, of any name. */
export const productsRun = () => [...total.values()].reduce((sum, t) => sum + t.ran, 0);

/** Counts anew: what a test says is about the test. */
export function forgetTallies() {
  for (const t of total.values()) t.ran = t.reused = t.ms = 0;
}

function tallyOf(name: string): Tally {
  let tally = total.get(name);
  if (!tally) total.set(name, (tally = { ran: 0, reused: 0, ms: 0 }));
  return tally;
}

/** For work that keeps results by its own inputs: says whether this time it ran. */
export function note(name: string, ran: boolean, ms = 0) {
  const tally = tallyOf(name);
  if (ran) tally.ran++;
  else tally.reused++;
  tally.ms += ms;
}

const lumps = new Map<string, Lump>();
/** Each piece of work with its time, while the engine is tested. `ours`: on the clock of this thread, not of the UI thread. */
export interface Worked { name: string; from: number; to: number; ours: boolean }
let diary: Worked[] | null = null;
export const keepDiary = () => void (diary = []);
export function takeDiary(): Worked[] {
  const kept = diary ?? [];
  diary = null;
  return kept;
}
let drops = 0;
/** Pictures of whole places that were begun and given up, because a newer one was wanted. */
export const picturesDropped = () => drops;
export const noteDrop = () => void drops++;
/** One strip of an image, on the UI thread's clock; `moved`: something was moving then. */
export interface Fill { from: number; to: number; moved: boolean }
let fillsMoved = 0;
/** How many strips were filled while something moved, since the lumps were last forgotten. */
export const fillsWhileMoving = () => fillsMoved;
export function noteFills(fills: readonly Fill[]) {
  for (const { from, to, moved } of fills) {
    noteLump('fill', to - from);
    if (moved) fillsMoved++;
    diary?.push({ name: 'fill', from, to, ours: false });
  }
}
export const lumpsSeen = (): ReadonlyMap<string, Lump> => new Map([...lumps].map(([name, l]) => [name, { ...l }]));
export const forgetLumps = () => {
  lumps.clear();
  fillsMoved = 0;
};
export function noteLump(name: string, ms: number) {
  const l = lumps.get(name) ?? { count: 0, longest: 0, over: 0 };
  lumps.set(name, { count: l.count + 1, longest: Math.max(l.longest, ms), over: l.over + (ms > SLICE_MS ? 1 : 0) });
}
/** Runs a piece that nothing can come between, and notes how long it held the thread. */
export function lump<T>(name: string, run: () => T): T {
  const start = performance.now();
  try {
    return run();
  } finally {
    const end = performance.now();
    noteLump(name, end - start);
    diary?.push({ name, from: start, to: end, ours: true });
  }
}

/** `keep` results stay, the last used first: two hours of light while one replaces the other. */
export function product<In extends readonly unknown[], Out>(name: string, make: (...input: In) => Out, equal?: (a: Out, b: Out) => boolean, keep = 1) {
  let last: { input: In; out: Out }[] = [];
  const tally = tallyOf(name);
  return (...input: In): Out => {
    const known = last.find((l) => l.input.length === input.length && l.input.every((v, i) => Object.is(v, input[i])));
    if (known) {
      tally.reused++;
      last = [known, ...last.filter((l) => l !== known)];
      return known.out;
    }
    const start = performance.now();
    let out = make(...input);
    tally.ran++;
    tally.ms += performance.now() - start;
    const same = equal && last.find((l) => equal(l.out, out));
    if (same) out = same.out;
    last = [{ input, out }, ...last].slice(0, keep);
    return out;
  };
}

/** Hands the old value on while the new one is equal, so what is made from it does not run. */
export function kept<V>(equal: (a: V, b: V) => boolean) {
  let last: V | undefined;
  return (next: V): V => (last !== undefined && equal(last, next) ? last : (last = next));
}

export const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
