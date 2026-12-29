/**
 * The pages above her home, drawn before they are opened (docs/ui/design_world_engine.md §5.1, §5.5):
 * a page slides in with what is on it. Each is kept as it was drawn, together with what that was read
 * from; one that may be outdated is made again before anyone sees it.
 */
import { Dimensions, PixelRatio } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

import type { ShaderPack, StylePack } from '../blocks/types';
import { deviceStore } from '../data/sqlite';
import type { TypeName } from '../data/schema';
import { getState as getI18nState } from '../i18n/store';
import type { Params } from '../protocol';
import { appClock } from '../time/appClock';
import { Home } from '../world/home';
import { Place, type Surroundings } from '../world/place';
import { fillAhead, isFilled } from '../world/PlaceView';
import type { Pours } from '../world/pour';
import { worldClock } from '../world/sky';
import { MOST_PLACES, type Stage } from '../world/stage';
import { isLow } from './blackBox';
import { rootOf, sourceFor } from './homeSource';
import { roomHistory, roomSource } from './roomHistory';
import { ROOM_PACKAGES, WORLD } from './config';

/** So many pages are kept as they were drawn; a screen of one takes ten megabytes. */
const KEPT = 6;
export type Around = Omit<Surroundings, 'hour'>;
export interface PageAt { room: string; page: string; params: Params; sheet: boolean }
interface Kept extends PageAt {
  key: string; slot: number; places: Map<string, Place>;
  /** What it was made of: the records' types, the day, the room's own state and how the app looks. Null: nobody can say. */
  of: { reads: ReadonlySet<TypeName>; day: string; state: number; look: string } | null;
  making: Promise<void> | null;
}
const kept = new Map<string, Kept>();
const placeOf = (k: Kept) => k.places.get(k.room);
const today = () => appClock.date().toDateString();
/** What the user may have set otherwise since: the language and its region, the size of text, the width, power saving. */
const lookOf = ({ saving, calm }: Around) => JSON.stringify([getI18nState().revision, PixelRatio.getFontScale(), Dimensions.get('window').width, saving, calm]);
/** The light a page is kept in may be this many hours old. */
const LIGHT_H = 0.5;

const listeners = new Set<() => void>();
/** Something kept may be outdated now. */
export const onOutdated = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
/** Counts everything that may outdate a page, so one that is being made then is made again. */
let changes = 0;
function outdate(which: (k: Kept) => boolean) {
  let any = false;
  changes++;
  for (const k of kept.values()) if (k.of && which(k)) {
    k.of = null;
    any = true;
  }
  if (any) listeners.forEach((l) => l());
}
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  deviceStore.listeners.add((types) => outdate((k) => [...k.of!.reads].some((t) => types.has(t))));
  roomHistory.onChange((room) => outdate((k) => k.room === room));
  // The light has moved on: whoever keeps pages ready looks after them.
  worldClock.subscribe(() => listeners.forEach((l) => l()));
}

const keyOf = ({ room, page, params, sheet }: PageAt) => JSON.stringify([room, page, params, sheet]);
function pageOf(at: PageAt): Kept {
  listen();
  const key = keyOf(at);
  let mine = kept.get(key);
  if (!mine) {
    const used = new Set([...kept.values()].map((k) => k.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    const { room, page, params, sheet } = at;
    mine = { room, page, params, sheet, key, slot, places: new Map(), of: null, making: null };
  }
  // The last used goes last.
  kept.delete(key);
  kept.set(key, mine);
  for (const old of [...kept.values()].slice(0, Math.max(0, kept.size - KEPT))) if (!old.making && !placeOf(old)?.watched) forget(old);
  return mine;
}
function forget(k: Kept) {
  kept.delete(k.key);
  placeOf(k)?.retire();
}
/** They go when the phone runs out of memory. What is on the screen, or on its way there, stays. */
export function forgetPages() {
  for (const k of [...kept.values()]) if (!k.making && !placeOf(k)?.watched) forget(k);
}

/** Whether it shows what is there now, as far as that can be known without asking the room. */
function isRight(k: Kept, around: Around): boolean {
  const { of } = k, place = placeOf(k);
  if (!of || !place?.shown || place.unfit) return false;
  try { return of.day === today() && of.state === deviceStore.stateRevision(k.room) && of.look === lookOf(around); } catch { return false; }
}
const isLit = (place: Place, saving: boolean) => saving || Math.abs((place.lit ?? 0) - worldClock.read()) <= LIGHT_H;
/** Whether it can be shown from the first moment on. */
export function canSlideIn(at: PageAt, around: Around): boolean {
  const k = pageOf(at), place = placeOf(k);
  return !!place && isRight(k, around) && isFilled(place);
}
/** How high the page is, in points; null while nobody knows. */
export function tallOf(at: PageAt): number | null {
  const k = kept.get(keyOf(at)), shown = k && placeOf(k)?.shown;
  return shown ? shown.h * shown.B : null;
}

export function homeFor(at: PageAt, around: Around, pack: StylePack, shader: ShaderPack): Home {
  const { room, page, params } = at, home = new Home([room], around, sourceFor(pack, shader, { page, params }), pageOf(at).places);
  home.places[0].casts = home.places[0].shelved = true;
  return home;
}
/** The user is on it: from now on it shows what they do, which is not what the next one begins with. */
export const beOn = (at: PageAt) => { pageOf(at).of = null; };

export interface With { around: Around; pack: StylePack; shader: ShaderPack; stage: Stage; pours: SharedValue<Pours> }

const TRIES = 3;
/** How many pages the user waits for just now: what is only made ahead stands back. */
let waitedFor = 0;
const calm: (() => void)[] = [];
const whenCalm = () => (waitedFor ? new Promise<void>((go) => calm.push(go)) : Promise.resolve());

async function make(k: Kept, { around, pack, shader }: With): Promise<void> {
  const of = { day: today(), state: deviceStore.stateRevision(k.room), look: lookOf(around) }, before = changes;
  const home = homeFor(k, around, pack, shader);
  try {
    await home.ahead();
    const reads = home.readsOf(0);
    if (reads && !home.failures.size && before === changes) k.of = { ...of, reads };
  } finally {
    home.close();
  }
}
/** Draws a page nobody sees yet, if it is not there as it should be. Nobody hears of what goes wrong: it is opened as any other then. */
export async function readyPage(at: PageAt, how: With, soon: boolean): Promise<void> {
  if (!soon && isLow()) return;
  if (soon) waitedFor++;
  try {
    if (!soon) await whenCalm();
    const k = pageOf(at);
    if (placeOf(k)?.watched) return;
    if (k.making) await k.making;
    // What it is made of may change meanwhile; its own code may do that with the tap that opens it.
    for (let i = 0; i < TRIES && !isRight(k, how.around); i++) await (k.making = make(k, how).catch(() => undefined).finally(() => { k.making = null; }));
    const place = placeOf(k);
    if (!soon && place && !isLit(place, how.around.saving)) {
      place.surround({ hour: worldClock.read() });
      // First what follows the picture, then the picture in the new light.
      for (let i = 0; i < TRIES && !isLit(place, how.around.saving); i++) await place.settled();
    }
    if (place && isRight(k, how.around)) await fillAhead(place, how.stage, how.pours, MOST_PLACES + k.slot, soon);
  } finally {
    if (soon && !--waitedFor) calm.splice(0).forEach((go) => go());
  }
}

/** The pages of a room the user may open next, and which of them its code opens as a sheet. */
export function pagesOf(room: string): PageAt[] {
  let script = '';
  try {
    const first = Object.hasOwn(ROOM_PACKAGES, room) ? ROOM_PACKAGES[room as keyof typeof ROOM_PACKAGES] : null;
    script = roomHistory.existingHead(room)?.document.script ?? (first ? roomSource.resolve(first as Parameters<typeof roomSource.resolve>[0]).script : '');
  } catch { /* The room's own open says what is wrong with it. */ }
  const root = rootOf(room), sheets = new Set([...script.matchAll(/\.sheet\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]));
  return (WORLD.rooms[room]?.pages ?? []).filter((page) => page !== root).map((page) => ({ room, page, params: {}, sheet: sheets.has(page) }));
}
