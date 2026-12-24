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
interface Door { wall: string; hour: number | null; her: { x: number; y: number; width: number; fixed?: boolean } | null }
let doors: Record<string, Door> = {};
let loaded: Promise<void> | null = null;

export function loadDoors(): Promise<void> {
  loaded ??= AsyncStorage.getItem(KEY).then((text) => {
    const kept = text ? JSON.parse(text) as unknown : null;
    if (kept && typeof kept === 'object') doors = { ...kept as typeof doors, ...doors };
  }).catch(() => undefined);
  return loaded;
}
const keyOf = (room: string, saving: boolean) => (saving ? room + '|flat' : room);

export function rememberDoor(room: string, saving: boolean, door: Door) {
  const key = keyOf(room, saving);
  if (JSON.stringify(doors[key]) === JSON.stringify(door)) return;
  doors[key] = door;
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

/** A colour seen in the light of one hour, as it looks at another. */
export function inLight(colour: string, then: number | null, now: number | null): string {
  if (then === now) return colour;
  const from = channels(plain(then)), to = channels(plain(now));
  return '#' + channels(colour).map((v, i) => Math.min(255, Math.round((v * to[i]) / Math.max(1, from[i]))).toString(16).padStart(2, '0')).join('');
}

/** The colour of a place's bare wall now. */
export function doorColour(room: string, saving: boolean, hour: number): string {
  const light = saving ? null : hour, door = doors[keyOf(room, saving)] ?? doors[keyOf(room, !saving)];
  return door ? inLight(door.wall, door.hour, light) : plain(light);
}
/** Where she stood in it, in points of the place; null when that is not known for a screen of this width. */
export function doorSpot(room: string, saving: boolean, width: number): Spot | null {
  const her = (doors[keyOf(room, saving)] ?? doors[keyOf(room, !saving)])?.her;
  return her && her.width === width ? { x: her.x, y: her.y, ...(her.fixed && { fixed: true }) } : null;
}
