/**
 * What was said and has not arrived yet. The router takes its time, and so does React: until then the
 * stack and the place in front are still the old ones, and nothing may be decided from those.
 */
import type { Entry } from './navigation';
import type { HostedEntry as StackItem } from './RoomHost';

/** The router has done what it was told within this long, or it never will. */
const ARRIVES_MS = 1000;
const NEW = '';

/** The page stack as it will be once the router has done all it was told. */
export function stackAhead(now = () => performance.now()) {
  let arrived: StackItem[] = [];
  let sent: { stack: StackItem[]; old: Set<string>; until: number } | null = null;
  const ahead = () => (sent && now() < sent.until ? sent.stack : arrived);
  const send = (stack: StackItem[]) => {
    sent = { stack, old: new Set(arrived.map((x) => x.key)), until: now() + ARRIVES_MS };
  };
  return {
    ahead,
    /** Something is on its way to the router. */
    moving: () => ahead() !== arrived,
    push: (entry: Entry) => send([...ahead(), { key: NEW, entry }]),
    /** Only so many are left. */
    cut: (count: number) => send(ahead().slice(0, Math.max(1, count))),
    /** The router shows this now. */
    arrive(stack: StackItem[]) {
      const s = sent;
      // The place in front of her home may change at any time.
      if (s && s.stack.length === stack.length && s.stack.every(({ key }, i) => !i || (key === NEW ? !s.old.has(stack[i].key) : key === stack[i].key))) sent = null;
      arrived = stack;
    },
  };
}
/** The user is still where they were. */
export function sameTop(a: StackItem[], b: StackItem[]): boolean {
  const x = a.at(-1)?.key, y = b.at(-1)?.key;
  return a.length === b.length && (x === y || x === NEW || y === NEW);
}

/** The places the camera has come to rest in and told the shell of, which is a moment behind. */
export function toldPlaces() {
  let said: number[] = [];
  return {
    last: () => said.at(-1),
    say: (place: number) => void said.push(place),
    /** The shell has another place in front. False when it does not have that from the camera. */
    hears(front: number): boolean {
      const at = said.indexOf(front);
      said = at < 0 ? [] : said.slice(at + 1);
      return at >= 0;
    },
    /** The shell has caught up. A place that was left again at once it never had in front, and none of that is waited for. */
    seen(front: number) {
      if (said.at(-1) === front) said = [];
    },
  };
}
