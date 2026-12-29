/**
 * What the app was doing before it was gone (design_agent §4.9): the steps of this run, what it took of
 * the phone's memory and an error that ended it, kept on the device as they happen. It holds the names
 * of pages and never what stands on them, and leaves the phone only when the user exports it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';

import { frameTimes, type Exit } from '../world/frameTimes';

const KEY = 'berrycubby.blackBox';
/** Runs before this one, steps of a run, and readings of the memory. */
const RUNS = 5, STEPS = 60, READINGS = 60;
const READ_EVERY_MS = 20_000, WRITE_AFTER_MS = 150;
const STACK_MOST = 3_000;
/** React Native tells of low memory only on an iPhone, and Android 14 no longer tells an app in front: so the phone is asked. */
const ASK_EVERY_MS = 5_000, LOW_LASTS_MS = 30_000;
/** Less than this part of the phone's memory free is little; Android itself calls it low only just before it ends apps. */
const FREE_LEAST = 0.06;
/** Whoever still does something this long after an error has survived it. */
const SURVIVED_MS = 2_000;

export interface Fault { at: string; message: string; stack: string; fatal: boolean }
export interface Run {
  from: string; last: string;
  /** The user had left the app when the last word of it was written: then the system may end it at any time. */
  away: boolean;
  steps: { at: string; what: string }[];
  /** MB. */
  memory: { at: string; mb: number }[];
  faults: Fault[];
}
/** How a run ended, as far as that can be told: `gone` is an end nobody asked for. */
export type Ending = 'error' | 'gone' | 'left';
export function endingOf(r: Run): Ending {
  // One that something was done after did not end it.
  const last = r.steps.at(-1)?.at ?? '', killed = r.faults.some((f) => f.fatal && Date.parse(last || f.at) - Date.parse(f.at) < SURVIVED_MS);
  return killed ? 'error' : r.away ? 'left' : 'gone';
}

const now = () => new Date().toISOString();
const run: Run = { from: now(), last: now(), away: false, steps: [], memory: [], faults: [] };
let before: Promise<Run[]> | null = null;
/** The runs before this one, the last first. */
export function earlierRuns(): Promise<Run[]> {
  before ??= AsyncStorage.getItem(KEY).then((text) => {
    const kept = text ? JSON.parse(text) as unknown : [];
    return Array.isArray(kept) ? (kept as Run[]).slice(0, RUNS) : [];
  }).catch(() => []);
  return before;
}
export const thisRun = (): Run => run;

let timer: ReturnType<typeof setTimeout> | undefined;
async function write() {
  timer = undefined;
  const runs = await earlierRuns();
  run.last = now();
  await AsyncStorage.setItem(KEY, JSON.stringify([run, ...runs].slice(0, RUNS + 1))).catch(() => undefined);
}
const soon = () => { timer ??= setTimeout(() => void write(), WRITE_AFTER_MS); };

/** The user got somewhere, or the app did something large. Never what the user wrote. */
export function step(what: string) {
  if (run.steps.at(-1)?.what === what) return;
  run.steps = [...run.steps, { at: now(), what }].slice(-STEPS);
  soon();
}
export function fault(error: unknown, fatal: boolean) {
  const e = error instanceof Error ? error : new Error(String(error));
  run.faults = [...run.faults, { at: now(), message: e.message.slice(0, 500), stack: (e.stack ?? '').slice(0, STACK_MOST), fatal }].slice(-10);
  // There may be no time left to wait.
  clearTimeout(timer);
  void write();
}
async function readMemory() {
  const mb = await frameTimes?.memory?.().catch(() => null);
  if (typeof mb !== 'number') return;
  run.memory = [...run.memory, { at: now(), mb: Math.round(mb) }].slice(-READINGS);
  soon();
}

const whenLow = new Set<() => void>();
/** What can be made again is let go of when the phone runs out of memory. */
export const onLow = (l: () => void) => {
  whenLow.add(l);
  return () => void whenLow.delete(l);
};
let lowUntil = 0;
/** Not the time to make anything nobody has asked for. */
export const isLow = () => performance.now() < lowUntil;
function ranLow() {
  const known = isLow();
  lowUntil = performance.now() + LOW_LASTS_MS;
  if (known) return;
  step('the phone ran low on memory');
  whenLow.forEach((l) => l());
}
async function askPhone() {
  const phone = await frameTimes?.phone?.().catch(() => null);
  if (phone && (phone.low || phone.free < phone.total * FREE_LEAST)) ranLow();
}

/** The ends of the app's earlier runs as Android wrote them down, the last first; none elsewhere or from an older build. */
export const exits = async (): Promise<Exit[]> => (await frameTimes?.exits?.().catch(() => null)) ?? [];

type ErrorUtils = { getGlobalHandler(): (e: unknown, fatal?: boolean) => void; setGlobalHandler(f: (e: unknown, fatal?: boolean) => void): void };
/** Begins to write. Returns how to end that. */
export function watchRun(): () => void {
  void earlierRuns().then(soon);
  // A browser reports there also what is caught and tried again; it says itself what was not caught.
  const web = Platform.OS === 'web' ? globalThis.window : undefined, { ErrorUtils: errors } = (web ? {} : globalThis) as { ErrorUtils?: ErrorUtils };
  const uncaught = (e: ErrorEvent) => fault(e.error ?? e.message, false);
  web?.addEventListener('error', uncaught);
  const old = errors?.getGlobalHandler?.();
  const heard = (e: unknown, fatal?: boolean) => {
    fault(e, !!fatal);
    old?.(e, fatal);
  };
  errors?.setGlobalHandler?.(heard);
  const app = AppState.addEventListener('change', (state) => {
    const away = state === 'background';
    if (away === run.away) return;
    run.away = away;
    step(away ? 'left the app' : 'came back');
    clearTimeout(timer);
    void write();
  });
  const low = AppState.addEventListener('memoryWarning', ranLow);
  void readMemory();
  const reading = setInterval(() => { if (!run.away) void readMemory(); }, READ_EVERY_MS);
  const asking = setInterval(() => { if (!run.away) void askPhone(); }, ASK_EVERY_MS);
  return () => {
    if (old && errors?.getGlobalHandler() === heard) errors.setGlobalHandler(old);
    web?.removeEventListener('error', uncaught);
    app.remove();
    low.remove();
    clearInterval(reading);
    clearInterval(asking);
    clearTimeout(timer);
    timer = undefined;
  };
}
