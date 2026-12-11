/**
 * The demo profile (design_agent §4.10). A marker read once at start says
 * whether this run is the demo; entering or leaving rewrites it and reloads.
 * Each entry is a new generation: its own database and storage keys, so
 * nothing of the user's is opened and nothing of the last demo is reused.
 * The demo is offered on the web only, where her scripts are on.
 */
import { Platform } from 'react-native';

const MARK = 'berrycubby.profile';
/** After leaving the demo to use your own key, the app opens at the key field. */
const OPEN_KEY = 'berrycubby.openKey';

/** The public site opens in the demo on a first visit. */
export const SITE = process.env.EXPO_PUBLIC_DEMO_SITE === '1';

function storage(): Storage | null {
  try {
    return Platform.OS === 'web' ? (globalThis.localStorage ?? null) : null;
  } catch {
    return null;
  }
}

function readMark(): { demo: number | null; openKey: boolean } {
  const s = storage();
  const mark = s?.getItem(MARK) ?? null;
  const openKey = s?.getItem(OPEN_KEY) === '1';
  if (openKey) s?.removeItem(OPEN_KEY);
  if (mark?.startsWith('demo:')) return { demo: Number(mark.slice(5)) || 1, openKey };
  if (mark === null && SITE && s) {
    s.setItem(MARK, 'demo:1');
    return { demo: 1, openKey };
  }
  return { demo: null, openKey };
}

const mark = readMark();

/** Whether the demo can be offered here. */
export const DEMO_AVAILABLE = storage() !== null;
/** This run's demo generation, or null outside the demo. */
export const DEMO_GENERATION = mark.demo;
/** Whether this run is the demo. */
export const DEMO = mark.demo !== null;
/** Whether the app should open at the key field: the user just left the demo for their own key. */
export const OPEN_KEY_FIELD = mark.openKey;

/** The demo's storage prefix and database name for a generation. */
export const demoKeyPrefix = (generation: number) => `demo${generation}:`;
export const demoDatabase = (generation: number) => `demo-${generation}.db`;

function reload() {
  (globalThis as { location?: { reload(): void } }).location?.reload();
}

/** Starts the app again at the chat, where the demo's next line waits. */
function reloadAtChat() {
  (globalThis as { location?: { replace(url: string): void } }).location?.replace('/chat');
}

const OLD = 'berrycubby.demoOld';
const LAST = 'berrycubby.demoLast';

/** Marks this run's demo data to be deleted at the next start. */
function retire(s: Storage) {
  if (DEMO_GENERATION === null) return;
  s.setItem(LAST, String(DEMO_GENERATION));
  s.setItem(OLD, [...oldGenerations(), DEMO_GENERATION].join(','));
}

function oldGenerations(): number[] {
  return (storage()?.getItem(OLD) ?? '').split(',').filter(Boolean).map(Number);
}

const cleaned = new Set<'keys' | 'files'>();
const ended = oldGenerations().filter((g) => g !== DEMO_GENERATION);

/**
 * The demo generations whose data is left to delete, read once at start.
 * They are forgotten only when both their keys and their files are gone,
 * so a part that fails is tried again at the next start.
 */
export function leftovers(): { generations: number[]; cleaned(part: 'keys' | 'files'): void } {
  return {
    generations: ended,
    cleaned(part) {
      cleaned.add(part);
      if (cleaned.size === 2) storage()?.removeItem(OLD);
    },
  };
}

/** Starts a fresh demo: the next run opens a new generation. */
export function enterDemo() {
  const s = storage();
  if (!s) return;
  retire(s);
  s.setItem(MARK, `demo:${Number(s.getItem(LAST) ?? 0) + 1}`);
  reloadAtChat();
}

/** Leaves the demo for the user's own app; with `toKey`, it opens at the key field. */
export function leaveDemo(toKey = false) {
  const s = storage();
  if (!s) return;
  retire(s);
  s.setItem(MARK, 'user');
  if (toKey) s.setItem(OPEN_KEY, '1');
  reload();
}
