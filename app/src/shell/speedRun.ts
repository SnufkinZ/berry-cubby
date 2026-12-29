/**
 * The standard speed test (docs/in_process/plan_feel.md §0, docs/ui/design_world_engine.md §7.1):
 * measured in the app as it is, in the user's own rooms. It sets nothing off, writes nothing, and
 * she is not told of the visits.
 */
import { useSyncExternalStore } from 'react';
import { Keyboard } from 'react-native';

import { reportOf, speed, type Frames, type SpeedReport } from '../render/speed';
import { checkMoving, checkOpened, memoryNow, recordUse, type Moving, type Opened, type Used } from '../world/check';
import type { Opening } from '../world/home';
import { WORLD } from './config';
import type { Entry } from './navigation';
import { hrefFor, placeOf } from './routes';
import { step } from './blackBox';
import { tested } from './tested';

/** Chat's field over the keyboard: how long that took, and how far above it stands; negative when it is covered. Null when no keyboard came. */
export interface KeyboardSeen { ms: number; above: number }
export interface Standard {
  kind: 'standard';
  saving: boolean; rooms: number;
  /** Something of hers in Chat is unread, so nobody went there. */
  skippedChat: boolean;
  /** This start of the app. */
  start: Opening | null;
  /** Opened anew, with nothing kept and with what the device keeps. */
  fresh: Opened | null; kept: Opened | null;
  moving: Moving | null;
  /** Sheets opened: `waits.sheet`. */
  pages: SpeedReport;
  keyboard: KeyboardSeen | null;
  /** MB, before and after. */
  memory: { before: number; after: number } | null;
}
export type SpeedResult = { kind: 'free'; report: SpeedReport; used: Used | null } | Standard;

export interface Driver {
  shell: () => { onBase: boolean; unread: boolean; top?: { entry: Entry }; dockTap(target: string): void; back(): void };
  router: { dismissAll(): void; canDismiss(): boolean; push(href: never): void };
  uiFrames: () => Frames;
}

const SHEETS = 3;
/** A page that takes longer than this has failed. */
const GIVE_UP_MS = 5_000;
/** Her home takes no longer than this to be there again. */
const REOPEN_MOST_MS = 10_000;
const KEYBOARD_MOST_MS = 2_000;
/** The page has moved out of the keyboard's way by then. */
const KEYBOARD_REST_MS = 600;
/** Between two steps: what the last one started gets done. */
const REST_MS = 350;
const SHEET: Entry = { kind: 'room', room: 'today', page: 'add', params: {}, sheet: true };
/** Sheets, moving, opened from nothing, opened with what is kept. */
const PARTS = 4;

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

export function startStandard() {
  if (state || speed.on()) return;
  step('speed test began');
  cancelled = false;
  state = { round: 1, rounds: PARTS };
  changed();
}

export const cancelStandard = () => {
  cancelled = true;
};

/** Counts while the user uses the app as usual. */
let using: Promise<(() => Promise<Used>) | null> = Promise.resolve(null);
export function startUse() {
  if (state || speed.on()) return;
  speed.start();
  const home = tested.home;
  using = home ? recordUse(home.stage).catch(() => null) : Promise.resolve(null);
}
export async function stopUse(ui: Frames) {
  const run = speed.stop(ui), end = await using;
  using = Promise.resolve(null);
  const used = (await end?.().catch(() => null)) ?? null;
  if (!run) return;
  result = { kind: 'free', report: reportOf([run]), used };
  changed();
}

const rest = (ms = REST_MS) => new Promise<void>((done) => setTimeout(done, ms));

class Cancelled extends Error {}
const goOn = () => {
  if (cancelled) throw new Cancelled();
};

async function until(ok: () => boolean, most = GIVE_UP_MS) {
  for (const end = Date.now() + most; !ok(); await rest(50)) {
    goOn();
    if (Date.now() > end) throw new Error('The speed test waited in vain');
  }
}

/** Puts the cursor into Chat's field, which is in view, and takes it away again. */
async function checkKeyboard(): Promise<KeyboardSeen | null> {
  const { field } = tested;
  if (!field) return null;
  const from = performance.now();
  let came: { ms: number; top: number } | null = null;
  const heard = Keyboard.addListener('keyboardDidShow', (e) => { came ??= { ms: performance.now() - from, top: e.endCoordinates.screenY }; });
  try {
    field.focus();
    for (const end = Date.now() + KEYBOARD_MOST_MS; !came && Date.now() < end; await rest(50)) goOn();
    const seen = came as { ms: number; top: number } | null;
    if (!seen) return null;
    await rest(KEYBOARD_REST_MS);
    const bottom = await new Promise<number>((done) => field.measureInWindow((_x, y, _w, h) => done(y + h)));
    return { ms: seen.ms, above: seen.top - bottom };
  } finally {
    heard.remove();
    field.blur();
    Keyboard.dismiss();
    await rest();
  }
}

export async function runStandard({ shell, router, uiFrames }: Driver) {
  let reopened = false;
  const stopped = () => cancelled;
  const part = (round: number) => {
    goOn();
    state = { round, rounds: PARTS };
    changed();
  };
  try {
    if (router.canDismiss()) router.dismissAll();
    await until(() => shell().onBase && !!tested.home);
    const { saving, home, view, stage, start } = tested.home!, before = await memoryNow();
    // Opening Chat would mark what she wrote as read.
    const skippedChat = shell().unread;
    shell().dockTap(home.places[0].id);
    await rest(1_000);

    speed.start();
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
    const pages = reportOf([speed.stop(uiFrames())!]);
    let keyboard: KeyboardSeen | null = null;
    if (!skippedChat) {
      shell().dockTap('chat');
      await rest(1_200);
      keyboard = await checkKeyboard();
      shell().dockTap(home.places[0].id);
      await rest(1_000);
    }

    part(2);
    const moving = await checkMoving(stage, home, view, home.places.length + (skippedChat ? 0 : 1), stopped);
    goOn();

    const reopen = async (kept: boolean): Promise<Opened | null> => {
      const { reopen: open } = tested;
      if (!open) return null;
      const old = tested.home;
      reopened = true;
      open(kept);
      await until(() => !!tested.home && tested.home !== old, REOPEN_MOST_MS);
      return checkOpened(tested.home!.stage, tested.home!.home, stopped);
    };
    part(3);
    const fresh = await reopen(false);
    part(4);
    const kept = await reopen(true);
    reopened = false;
    goOn();
    const after = await memoryNow();
    result = { kind: 'standard', saving, rooms: home.places.length, skippedChat, start: start(), fresh, kept, moving, pages, keyboard, memory: before !== null && after !== null ? { before, after } : null };
  } catch (error) {
    if (!(error instanceof Cancelled)) console.warn('[speed] the standard test failed', error);
  } finally {
    speed.stop(uiFrames());
    // Stopped in between, her home would go on without keeping its pictures.
    if (reopened) tested.reopen?.(true);
    if (shell().top?.entry.kind !== 'screen') router.push(hrefFor({ kind: 'screen', name: 'feel' }) as never);
    // She is told of openings again only once no room of the walk is in front.
    await rest();
    state = null;
    step('speed test ended');
    changed();
  }
}
