/**
 * The page stack rules (docs/ui/design_navigation.md §5.1–5.2) as pure
 * functions: given the current stack and an action, decide what happens.
 * The shell carries out the decision through the router; nothing here
 * touches React or the router.
 */
import type { NavigateRequest, Params } from '../protocol/index.ts';

/** One entry of the global page stack. `page: null` is the room's root page. */
export type Entry =
  | { kind: 'room'; room: string; page: string | null; params: Params; sheet?: true; visitStart?: true }
  | { kind: 'chat' }
  | { kind: 'screen'; name: 'profile' | 'settings' | 'rooms' | 'memory' | 'prompts' | 'folder' | 'trouble' | 'feel' | 'diary' | 'dev' };

export interface World {
  /** Every room that exists, with its page names (the first is the root page). */
  rooms: Record<string, { pages: string[] }>;
  /** Her dock slots, in order (Chat is always added at the end). */
  dock: string[];
  /** The room cold start opens. */
  home: string;
}

export type Op =
  | { type: 'replaceBase'; entry: Entry }
  | { type: 'push'; entry: Entry }
  | { type: 'pop' }
  /** Back to an entry that lies below; a base shows `entry` then. */
  | { type: 'backTo'; index: number; entry: Entry }
  | { type: 'scrollTop' }
  | { type: 'exitApp' }
  | { type: 'none' };

export type RefusalReason =
  | 'not_on_top'
  | 'unknown_room'
  | 'unknown_page'
  | 'depth'
  | 'stack_full'
  | 'sheet'
  | 'bad_params'
  | 'nothing_to_close'
  | 'not_base';

export type Decision = { ok: true; op: Op } | { ok: false; reason: RefusalReason };

/** Pages of one room in one visit, root page included, sheets not counted (§5.2). */
export const MAX_VISIT_DEPTH = 4;
export const MAX_STACK = 12;
export const MAX_PARAM_LENGTH = 200;

const ok = (op: Op): Decision => ({ ok: true, op });
const refuse = (reason: RefusalReason): Decision => ({ ok: false, reason });

export const roomRoot = (room: string): Entry => ({ kind: 'room', room, page: null, params: {} });

/** The page an entry shows: its own page, or the room's root page. */
export function pageOf(world: World, e: Extract<Entry, { kind: 'room' }>): string | undefined {
  return e.page ?? world.rooms[e.room]?.pages[0];
}

/** A base is the root page of a dock room, or Chat. */
export function isBase(world: World, e: Entry): boolean {
  if (e.kind === 'chat') return true;
  return e.kind === 'room' && e.page === null && !e.sheet && !e.visitStart && world.dock.includes(e.room);
}

export function sameEntry(a: Entry, b: Entry): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'chat') return true;
  if (a.kind === 'screen') return a.name === (b as typeof a).name;
  const x = b as typeof a;
  return a.room === x.room && a.page === x.page && !!a.sheet === !!x.sheet && JSON.stringify(a.params) === JSON.stringify(x.params);
}

/** Names the routes use for themselves; params cannot take them. */
export const RESERVED_PARAMS = ['roomId', 'page'] as const;

/** Params are flat values meant for ids; keys starting with `_` and the route's own names are the platform's. */
export function validParams(p: unknown): p is Params {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  for (const [k, v] of Object.entries(p)) {
    if (k.startsWith('_') || !k || (RESERVED_PARAMS as readonly string[]).includes(k)) return false;
    if (typeof v === 'string') {
      if (v.length > MAX_PARAM_LENGTH) return false;
    } else if (typeof v === 'number') {
      if (!Number.isFinite(v)) return false;
    } else if (typeof v !== 'boolean') return false;
  }
  return true;
}

/** How many pages the visit on top of the stack already has (sheets not counted). */
export function visitDepth(stack: Entry[]): number {
  let n = 0;
  const top = [...stack].reverse().find((e) => !(e.kind === 'room' && e.sheet));
  if (!top || top.kind !== 'room') return 0;
  for (let i = stack.length - 1; i >= 0; i--) {
    const e = stack[i];
    if (e.kind !== 'room' || e.room !== top.room) break;
    if (e.sheet) continue;
    n++;
    if (e.visitStart || isBaseLike(e)) break;
  }
  return n;
}

/** A root page that starts a visit by being at the bottom of a run. */
const isBaseLike = (e: Extract<Entry, { kind: 'room' }>) => e.page === null;

const top = (stack: Entry[]) => stack[stack.length - 1];

/** Tapping a dock entry (`'chat'` or a room id). */
export function dockTap(stack: Entry[], world: World, target: string): Decision {
  if (stack.length !== 1) return refuse('not_base');
  const entry: Entry = target === 'chat' ? { kind: 'chat' } : roomRoot(target);
  if (entry.kind === 'room' && !world.rooms[entry.room]) return refuse('unknown_room');
  return ok(sameEntry(stack[0], entry) ? { type: 'scrollTop' } : { type: 'replaceBase', entry });
}

/** The back button, an edge swipe or Android back (the dialog is closed by the shell first). */
export function systemBack(stack: Entry[], world: World): Decision {
  if (stack.length > 1) return ok({ type: 'pop' });
  const base = stack[0];
  if (base && !(base.kind === 'room' && base.room === world.home && base.page === null)) {
    return ok({ type: 'replaceBase', entry: roomRoot(world.home) });
  }
  return ok({ type: 'exitApp' });
}

/** The page an entry shows is the one asked for, however it was come upon. */
const shows = (world: World, e: Entry, want: Extract<Entry, { kind: 'room' }>) =>
  e.kind === 'room' && !e.sheet && e.room === want.room && pageOf(world, e) === pageOf(world, want) && JSON.stringify(e.params) === JSON.stringify(want.params);

/**
 * Going to a page (§5.2): back to it when it lies below, and to its place in her home when it is the
 * root page of a dock room, so there is never a second one of either above the first. Null: it is a new page.
 */
function wayTo(stack: Entry[], world: World, want: Extract<Entry, { kind: 'room' }>): Decision | null {
  const last = stack.length - 1;
  if (last >= 0 && shows(world, stack[last], want)) return ok({ type: 'scrollTop' });
  for (let index = last - 1; index >= 0; index--) if (shows(world, stack[index], want)) return ok({ type: 'backTo', index, entry: stack[index] });
  const base = stack[0], root = roomRoot(want.room);
  if (!base || !isBase(world, base) || !world.dock.includes(want.room) || !shows(world, root, want)) return null;
  return ok(last === 0 ? { type: 'replaceBase', entry: root } : { type: 'backTo', index: 0, entry: root });
}
/** A room from the list of rooms. */
export function openRoom(stack: Entry[], world: World, room: string): Decision {
  const want = roomRoot(room) as Extract<Entry, { kind: 'room' }>;
  if (!world.rooms[room]) return refuse('unknown_room');
  return wayTo(stack, world, want) ?? runningLink(stack, world, want);
}

/**
 * A script's request. `fromIsTop` says whether the requesting page instance
 * is the one on top; a room may navigate only from what the user sees.
 */
export function scriptRequest(stack: Entry[], world: World, room: string, req: NavigateRequest, fromIsTop: boolean): Decision {
  if (!fromIsTop) return refuse('not_on_top');
  const t = top(stack);
  const inSheet = t?.kind === 'room' && !!t.sheet;
  const params = req.params ?? {};
  if (req.action === 'back') return stack.length > 1 ? ok({ type: 'pop' }) : refuse('nothing_to_close');
  if (!validParams(params)) return refuse('bad_params');
  if (inSheet) return refuse('sheet');
  if (req.action === 'go') {
    const target = req.room ?? '';
    const r = world.rooms[target];
    if (!r) return refuse('unknown_room');
    if (req.page !== undefined && !r.pages.includes(req.page)) return refuse('unknown_page');
    const page = req.page === undefined || req.page === r.pages[0] ? null : req.page, entry = { kind: 'room', room: target, page, params } as const;
    const there = wayTo(stack, world, entry);
    if (there) return there;
    if (stack.length + 1 > MAX_STACK) return refuse('stack_full');
    return ok({ type: 'push', entry: { ...entry, visitStart: true } });
  }
  const pages = world.rooms[room]?.pages ?? [];
  if (!req.page || !pages.includes(req.page)) return refuse('unknown_page');
  const entry = { kind: 'room', room, page: req.page, params } as const, there = req.action === 'push' ? wayTo(stack, world, entry) : null;
  if (there) return there;
  if (stack.length + 1 > MAX_STACK) return refuse('stack_full');
  if (req.action === 'sheet') {
    return ok({ type: 'push', entry: { kind: 'room', room, page: req.page, params, sheet: true } });
  }
  if (visitDepth(stack) + 1 > MAX_VISIT_DEPTH) return refuse('depth');
  return ok({ type: 'push', entry });
}

/** "Open Chat" in the dialog pushes Chat above the current page (§5.7). */
export function openChat(stack: Entry[]): Decision {
  const t = top(stack);
  if (t?.kind === 'chat') return ok({ type: 'none' });
  if (stack.length + 1 > MAX_STACK) return refuse('stack_full');
  return ok({ type: 'push', entry: { kind: 'chat' } });
}

/** A cold-start link opens above Today, including links to another dock entry. */
export function coldStart(world: World, target: Entry | null): Entry[] {
  const home = roomRoot(world.home);
  if (!target || !valid(world, target)) return [home];
  return sameEntry(home, target) ? [home] : [home, target];
}

/** A link while running: pushed on the current stack, unless that very page is already on top. */
export function runningLink(stack: Entry[], world: World, target: Entry | null): Decision {
  if (!target || !valid(world, target)) return refuse(target?.kind === 'room' && !world.rooms[target.room] ? 'unknown_room' : 'unknown_page');
  const t = top(stack);
  if (t && sameEntry(t, target)) return ok({ type: 'none' });
  if (stack.length + 1 > MAX_STACK) return refuse('stack_full');
  return ok({ type: 'push', entry: target });
}

/**
 * The top entry's page was taken away by a reload (she removed or renamed it,
 * or an undo did): it leaves the stack, or a base shows the room's first page.
 * A removed room leaves too; a lone base whose room left the dock gives way to home.
 */
export function pageGone(stack: Entry[], world: World): Decision | null {
  const t = top(stack);
  if (t?.kind !== 'room') return null;
  const pages = world.rooms[t.room]?.pages;
  // A removed room, or a base whose room left the dock, gives way to home.
  if (!pages) return stack.length > 1 ? ok({ type: 'pop' }) : ok({ type: 'replaceBase', entry: roomRoot(world.home) });
  if (t.page === null) return stack.length === 1 && !t.sheet && !world.dock.includes(t.room) && t.room !== world.home
    ? ok({ type: 'replaceBase', entry: roomRoot(world.home) }) : null;
  if (pages.includes(t.page)) return null;
  return stack.length > 1 ? ok({ type: 'pop' }) : ok({ type: 'replaceBase', entry: roomRoot(t.room) });
}

export function valid(world: World, e: Entry): boolean {
  if (e.kind !== 'room') return true;
  const r = world.rooms[e.room];
  if (!r) return false;
  if (e.page !== null && !r.pages.includes(e.page)) return false;
  return validParams(e.params);
}
