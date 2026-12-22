/**
 * The standard speed test (docs/in_process/plan_feel.md §0): the same visits,
 * presses and sheet on both canvases, in the order A B B A after one round that
 * does not count, so that filled caches favour neither. It presses without
 * setting anything off, and she is not told of the visits.
 */
import { useSyncExternalStore } from 'react';

import { getRoomSurface, setRoomSurface, type Surface } from '../render/blocks/surface';
import { reportOf, speed, type Frames, type Run, type SpeedReport } from '../render/speed';
import { MAX_DOCK_SLOTS, WORLD } from './config';
import { roomRoot, type Entry } from './navigation';
import { dockSlots } from './registry';
import { hrefFor, placeOf } from './routes';

export type SpeedResult =
  | { kind: 'free'; canvas: 'a' | 'b'; report: SpeedReport }
  | { kind: 'standard'; a: SpeedReport; b: SpeedReport };

export interface Driver {
  shell: () => { onBase: boolean; unread: boolean; top?: { entry: Entry }; dockTap(target: string): void; back(): void };
  router: { dismissAll(): void; canDismiss(): boolean; push(href: never): void };
  uiFrames: () => Frames;
}

const ORDER: readonly Surface[] = ['SurfaceView', 'SurfaceView', 'TextureView', 'TextureView', 'SurfaceView'];
const LAPS = 2;
const PRESSES = 5;
const SHEETS = 2;
/** A page that takes longer than this has failed. */
const GIVE_UP_MS = 5_000;
/** Between two steps: what the last one started gets done. */
const REST_MS = 350;
const SHEET: Entry = { kind: 'room', room: 'today', page: 'add', params: {}, sheet: true };

let state: { round: number; rounds: number } | null = null;
let cancelled = false;
/** The last result outlives its page. */
let result: SpeedResult | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const changed = () => listeners.forEach((l) => l());

export const useStandard = () => useSyncExternalStore(subscribe, () => state, () => state);
export const lastResult = () => result;
export const useSpeedResult = () => useSyncExternalStore(subscribe, lastResult, lastResult);
/** Whether the app is walking through its rooms by itself. */
export const standardRunning = () => state !== null;

export function keepResult(next: SpeedResult) {
  result = next;
  changed();
}

export function startStandard() {
  if (state || speed.on()) return;
  cancelled = false;
  state = { round: 1, rounds: ORDER.length };
  changed();
}

export const cancelStandard = () => {
  cancelled = true;
};

const rest = (ms = REST_MS) => new Promise<void>((done) => setTimeout(done, ms));

class Cancelled extends Error {}
const goOn = () => {
  if (cancelled) throw new Cancelled();
};

async function until(ok: () => boolean) {
  for (const end = Date.now() + GIVE_UP_MS; !ok(); await rest(50)) {
    goOn();
    if (Date.now() > end) throw new Cancelled();
  }
}

export async function runStandard({ shell, router, uiFrames }: Driver) {
  const before = getRoomSurface();
  const runs: { surface: Surface; run: Run }[] = [];
  try {
    if (router.canDismiss()) router.dismissAll();
    await until(() => shell().onBase);
    const rooms = dockSlots().slice(0, MAX_DOCK_SLOTS).map((d) => d.room);
    // Opening Chat would mark what she wrote as read.
    const places = [...rooms.filter((r) => r !== WORLD.home), ...(shell().unread ? [] : ['chat']), WORLD.home];
    const front = () => {
      const top = shell().top?.entry;
      return top?.kind === 'chat' ? 'chat' : top?.kind === 'room' ? top.room : undefined;
    };
    const visit = async (place: string) => {
      goOn();
      if (front() === place) return;
      shell().dockTap(place);
      await speed.settled(GIVE_UP_MS);
      await until(() => front() === place);
      await rest();
    };
    for (const [i, surface] of ORDER.entries()) {
      state = { round: i + 1, rounds: ORDER.length };
      changed();
      await visit(WORLD.home);
      setRoomSurface(surface);
      await rest(800);
      speed.start();
      await rest(100);
      for (let lap = 0; lap < LAPS; lap++) for (const place of places) await visit(place);
      const tester = speed.pressTester(placeOf(roomRoot(WORLD.home)));
      for (let n = 0; tester && n < PRESSES; n++) {
        goOn();
        speed.pressed();
        if (!tester.down()) {
          speed.pressOver(true);
          break;
        }
        await speed.settled(GIVE_UP_MS);
        tester.up();
        await rest();
      }
      for (let n = 0; WORLD.rooms.today?.pages.includes('add') && n < SHEETS; n++) {
        goOn();
        speed.leaving('sheet', placeOf(SHEET));
        router.push(hrefFor(SHEET) as never);
        await speed.settled(GIVE_UP_MS);
        await rest();
        shell().back();
        await until(() => shell().onBase);
        await rest();
      }
      const run = speed.stop(uiFrames());
      if (run && i > 0) runs.push({ surface, run });
    }
    const of = (which: Surface) => reportOf(runs.filter((r) => r.surface === which).map((r) => r.run));
    result = { kind: 'standard', a: of('SurfaceView'), b: of('TextureView') };
  } catch (error) {
    if (!(error instanceof Cancelled)) console.warn('[speed] the standard test failed', error);
  } finally {
    speed.stop(uiFrames());
    setRoomSurface(before);
    if (shell().top?.entry.kind !== 'screen') router.push(hrefFor({ kind: 'screen', name: 'feel' }) as never);
    // She is told of openings again only once no room of the walk is in front.
    await rest();
    state = null;
    changed();
  }
}
