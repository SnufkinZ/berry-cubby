import { toRaw } from '@vue/reactivity';
import type { Checkpoint, Turn } from '../types';
import type { NavigateRequest } from '../../protocol';
import { GuestRoom, type CompiledRoom } from './room';
import { withLine } from './line';
import { encode } from './wire';
import { GuestData } from './data';
import { DataError } from '../../data/schema';

const compileFunction = Function;
const NativeDate = Date;
let now = 0;
let random = 0;
function nextDraw() {
  random = (Math.imul(1664525, random) + 1013904223) >>> 0;
  return random / 0x100000000;
}

function sealRealm() {
  function TurnDate(this: unknown, ...args: unknown[]) {
    if (!new.target) return new NativeDate(now).toString();
    return Reflect.construct(NativeDate, args.length ? args : [now], new.target);
  }
  TurnDate.prototype = NativeDate.prototype;
  Object.defineProperty(NativeDate.prototype, 'constructor', { value: TurnDate });
  Object.assign(TurnDate, { now: () => now, UTC: NativeDate.UTC, parse: NativeDate.parse });
  Object.defineProperty(globalThis, 'Date', { value: TurnDate });
  Object.defineProperty(Math, 'random', { value: nextDraw });
  for (const fn of [function () {}, async function () {}, function* () {}, async function* () {}])
    Object.defineProperty(Object.getPrototypeOf(fn), 'constructor', { value: undefined, writable: false, configurable: false });
  for (const name of ['eval','Function','performance','SharedArrayBuffer','Atomics','WeakRef','FinalizationRegistry','console'])
    Reflect.deleteProperty(globalThis, name);
  // Protect the intrinsics also used by the trusted renderer, checkpoint and wire encoder.
  const seen = new Set<object>();
  function freeze(value: unknown) {
    if (!value || (typeof value !== 'object' && typeof value !== 'function') || seen.has(value)) return;
    seen.add(value);
    for (const key of Reflect.ownKeys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key)!;
      freeze(desc.value); freeze(desc.get); freeze(desc.set);
    }
    freeze(Object.getPrototypeOf(value));
    Object.freeze(value);
  }
  freeze(globalThis);
}

function restoredState(cp?: Checkpoint) {
  if (!cp) return Object.create(null);
  const values = JSON.parse(JSON.stringify(cp.state));
  for (const path of cp.dates) {
    let parent = values;
    for (const key of path.slice(0, -1)) parent = parent[key];
    const key = path[path.length - 1];
    parent[key] = new Date(parent[key] ?? NaN);
  }
  return values;
}

let setup: CompiledRoom['setup'];
let room: GuestRoom;
let data: GuestData;
let current: Turn;
let rebuilding: Checkpoint | undefined;
let failure: string | undefined;

function diagnostic(e: unknown) {
  return withLine(e).slice(0, 300);
}

/** The native core retains the callable privately. No bridge is installed on the global object. */
export function dispatch(phase: string, turn: Turn, write: (section: number, chunk: string) => void) {
  if (phase === 'compile') {
    if (turn.kind !== 'load') throw new Error('expected load');
    sealRealm();
    setup = compileFunction('__api', '__props', '"use strict";\n' + turn.pkg.script) as CompiledRoom['setup'];
    return;
  }
  try {
    if (phase === 'begin') {
      current = turn;
      now = NativeDate.parse(turn.now);
      if (turn.kind === 'load') data = new GuestData(turn.pkg.data, turn.pkg.types as ConstructorParameters<typeof GuestData>[1]);
      data.begin(turn);
      if (turn.kind === 'load') {
        rebuilding = turn.checkpoint;
        random = rebuilding?.random ?? turn.seed;
        room = new GuestRoom({ id: turn.pkg.id, setup, pages: turn.pkg.pages, blocks: turn.pkg.blocks, arts: turn.pkg.arts }, restoredState(rebuilding), rebuilding?.acks ?? {}, data);
        room.setPlaying(turn.playing);
        room.start(turn.props);
      } else {
        if (turn.kind !== 'message' || !turn.reconstructing) rebuilding = undefined;
        room.setSky(turn.sky);
        room.setPlaying(turn.playing);
        room.begin(turn.kind === 'message' ? turn.msg : { type: turn.kind });
      }
      return;
    }
    if (failure !== undefined) throw new Error(failure);
    if (phase === 'watch') { room.flushWatchers(); return; }
    if (current.kind === 'load' && rebuilding) room.restore();
    room.finish(current.kind === 'message' ? current.msg : current.kind === 'load' ? undefined : { type: current.kind });
    const messages = room.out.splice(0);
    const out = messages.filter(m => m.type !== 'navigate');
    const navigate = messages.filter((m): m is NavigateRequest => m.type === 'navigate');
    encode({ out, navigate, ...data.effects() }, chunk => write(0, chunk));
    const dates: (string | number)[][] = [];
    if (rebuilding) random = rebuilding.random;
    const cp = { state: Object.fromEntries([...room.state].map(([k, slot]) => [k, toRaw(slot.value)])),
      dates, random, acks: room.exportAcks() };
    encode(cp, chunk => write(1, chunk), dates);
    return true;
  } catch (e) {
    failure ??= diagnostic(e);
    if (phase === 'finish') return JSON.stringify({
      ok: false, reason: data?.limitFailure || (e instanceof DataError && e.code === 'data_limit') ? 'data_limit' : 'error', detail: failure,
    });
  }
}
