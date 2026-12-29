/**
 * What is known of a place before anything of it is drawn (docs/ui/design_world_engine.md §5.3):
 * the colour of its wall and where she stands, kept from the last time, so that the cover of the
 * next opening is already the place's own.
 */
import { WARM_CABIN } from '../blocks/packs/warmCabin';
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import AsyncStorage from '../profile/storage';
import { wallColour } from '../render/blocks/wallColour';
import type { Spot } from './figure';

const KEY = 'berrycubby.world.door';
/** `hour`: the light the colour was seen in; null for the picture of power saving, which has none. */
interface Door { wall: string; hour: number | null; /** The colour by whole hours of the day it was seen in. */ seen?: Record<string, string>; her: { x: number; y: number; width: number; fixed?: boolean } | null }
let doors: Record<string, Door> = {};
let loaded: Promise<void> | null = null;

export function loadDoors(): Promise<void> {
  loaded ??= AsyncStorage.getItem(KEY).then((text) => {
    const kept = text ? JSON.parse(text) as unknown : null;
    if (kept && typeof kept === 'object') doors = { ...kept as typeof doors, ...doors };
  }).catch(() => undefined);
  return loaded;
}
/** So much of a channel the light of one hour does not explain. */
const PAINTED = 32;
const keyOf = (room: string, saving: boolean) => (saving ? room + '|flat' : room);

export function rememberDoor(room: string, saving: boolean, door: Omit<Door, 'seen'>) {
  const key = keyOf(room, saving);
  const at = door.hour === null ? null : String(Math.round(door.hour) % 24), before = doors[key]?.seen ?? {};
  // Quite another colour at the same hour: she painted the wall, so what was seen before says nothing any more.
  const painted = at !== null && !!before[at] && channels(before[at]).some((v, i) => Math.abs(v - channels(door.wall)[i]) > PAINTED);
  const next: Door = { ...door, seen: { ...(!painted && before), ...(at !== null && { [at]: door.wall }) } };
  if (JSON.stringify(doors[key]) === JSON.stringify(next)) return;
  doors[key] = next;
  AsyncStorage.setItem(KEY, JSON.stringify(doors)).catch(() => undefined);
}

const bare = new Map<string, string>();
/** The pack's own wall, which a room has as long as nothing else is known. */
function plain(hour: number | null): string {
  const key = String(hour);
  let colour = bare.get(key);
  if (!colour) bare.set(key, (colour = wallColour(WARM_CABIN, hour ?? 0, WARM_CABIN_SHADER, hour !== null)));
  return colour;
}
const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** What a colour may gain or lose against the plain wall when it was seen in quite another light: a lamp may have been on it. */
const APART_H = 3, MOST = 1.3, LEAST = 0.6;
/** No wall is brighter than this. */
const BRIGHTEST = 244;
const between = (a: number, b: number) => Math.min(Math.abs(a - b), 24 - Math.abs(a - b));

/** A colour seen in the light of one hour, as it looks at another. */
export function inLight(colour: string, then: number | null, now: number | null): string {
  if (then === now) return colour;
  const from = channels(plain(then)), to = channels(plain(now)), far = then === null || now === null || between(then, now) > APART_H;
  const lit = channels(colour).map((v, i) => {
    const against = v / Math.max(1, from[i]);
    return to[i] * (far ? Math.min(MOST, Math.max(LEAST, against)) : against);
  });
  // All channels together, so it stays the same colour and does not turn yellow or white.
  const down = Math.min(1, BRIGHTEST / Math.max(...lit));
  return '#' + lit.map((v) => Math.round(v * down).toString(16).padStart(2, '0')).join('');
}

/** The colour of a place's bare wall now. */
export function doorColour(room: string, saving: boolean, hour: number): string {
  const light = saving ? null : hour, door = doors[keyOf(room, saving)] ?? doors[keyOf(room, !saving)];
  if (!door) return plain(light);
  // As it was seen nearest to this hour on any day.
  const seen = light === null ? [] : Object.entries(door.seen ?? {}).map(([at, wall]) => ({ at: Number(at), wall })).sort((a, b) => between(a.at, light) - between(b.at, light));
  return seen.length ? inLight(seen[0].wall, seen[0].at, light) : inLight(door.wall, door.hour, light);
}
/** Where she stood in it, in points of the place; null when that is not known for a screen of this width. */
export function doorSpot(room: string, saving: boolean, width: number): Spot | null {
  const her = (doors[keyOf(room, saving)] ?? doors[keyOf(room, !saving)])?.her;
  return her && her.width === width ? { x: her.x, y: her.y, ...(her.fixed && { fixed: true }) } : null;
}
