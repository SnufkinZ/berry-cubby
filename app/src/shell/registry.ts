/**
 * The room registry and the saved dock (docs/ui/design_navigation.md §4.2):
 * the bundled rooms joined by the rooms she builds, from room history, and
 * the dock as saved on the device.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import type { Art } from '../blocks/types';
import { DOCK, HOME_ROOM, MAX_DOCK_SLOTS, ROOMS, ROOM_PACKAGES, WORLD, type DockSlot } from './config';
import { roomHistory } from './roomHistory';

/** One saved dock slot. */
export interface SavedSlot {
  room: string;
  pinnedBy?: 'user';
}
/** A dock slot as drawn: an official icon, or her room's icon art. */
export type ShownSlot = DockSlot & { art?: Art };

const KEY = 'berrycubby.dock';
const bundled = (room: string) => Object.hasOwn(ROOM_PACKAGES, room);
const firstDock = (): SavedSlot[] =>
  DOCK.filter((s) => bundled(s.room)).slice(0, MAX_DOCK_SLOTS).map(({ room, pinnedBy }) => ({ room, ...(pinnedBy && { pinnedBy }) }));

let saved: SavedSlot[] = firstDock();
/** Her rooms' icon art, by room. */
const icons = new Map<string, Art>();
let revision = 0;
const listeners = new Set<() => void>();

export function subscribeRegistry(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const registryRevision = () => revision;
/** Renders again when the registry or the dock changes. */
export const useRegistry = () => useSyncExternalStore(subscribeRegistry, registryRevision, registryRevision);
function changed() {
  revision++;
  listeners.forEach((l) => l());
}

/** Whether a room is one she built. */
export const isHerBuilt = (room: string) => !bundled(room) && Object.hasOwn(ROOMS, room);

/** Every room in the registry, dock rooms first. */
export function registryRooms(): string[] {
  const all = Object.keys(ROOMS).filter((id) => Object.hasOwn(WORLD.rooms, id));
  return [...saved.map((s) => s.room).filter((r) => all.includes(r)), ...all.filter((r) => !saved.some((s) => s.room === r))];
}

/** The dock's slots as saved, in order. */
export const dockRooms = () => saved.map((s) => s.room);

/** The dock as drawn. */
export function dockSlots(): ShownSlot[] {
  return saved.flatMap((s): ShownSlot[] => {
    const official = DOCK.find((d) => d.room === s.room);
    if (official) return [{ ...official, ...(s.pinnedBy && { pinnedBy: s.pinnedBy }) }];
    const entry = ROOMS[s.room];
    if (!entry?.title) return [];
    const art = icons.get(s.room);
    return [{ room: s.room, icon: 'home', label: entry.title, ...(art && { art }), ...(s.pinnedBy && { pinnedBy: s.pinnedBy }) }];
  });
}
/** A room's icon art, for her rooms that have one. */
export const roomIcon = (room: string) => icons.get(room);

/** Reads her rooms from history into the registry and the world; a removed room leaves the dock too. */
export function syncRooms() {
  const hers = roomHistory.herRooms();
  const ids = new Set(hers.map((h) => h.room));
  for (const id of Object.keys(ROOMS))
    if (!bundled(id) && !ids.has(id)) {
      delete ROOMS[id];
      delete WORLD.rooms[id];
      icons.delete(id);
    }
  for (const h of hers) {
    ROOMS[h.room] = { id: h.room, kind: 'app', title: { text: h.title } };
    const head = roomHistory.existingHead(h.room);
    if (head) WORLD.rooms[h.room] = { pages: head.document.pages.map((p) => p.name) };
    const art = h.icon ? head?.document.arts[h.icon] : undefined;
    if (art) icons.set(h.room, art);
    else icons.delete(h.room);
  }
  const kept = saved.filter((s) => bundled(s.room) || ids.has(s.room));
  if (kept.length !== saved.length) save(kept);
  else WORLD.dock = dockRooms();
  changed();
}

function save(next: SavedSlot[]) {
  saved = next;
  WORLD.dock = dockRooms();
  AsyncStorage.setItem(KEY, JSON.stringify(saved)).catch(() => undefined);
}

let loaded: Promise<void> | null = null;
/** Loads the saved dock and her rooms, once; later room changes follow history. */
export function loadRegistry(): Promise<void> {
  loaded ??= (async () => {
    try {
      const text = await AsyncStorage.getItem(KEY);
      const list = text ? (JSON.parse(text) as unknown) : null;
      if (Array.isArray(list))
        saved = list
          .filter((s): s is SavedSlot => !!s && typeof s.room === 'string')
          .map((s) => ({ room: s.room, ...(s.pinnedBy === 'user' && { pinnedBy: 'user' as const }) }))
          .slice(0, MAX_DOCK_SLOTS);
    } catch {
      // A dock that cannot be read is the bundled one.
    }
    if (!saved.some((s) => s.room === HOME_ROOM)) saved = firstDock();
    syncRooms();
    roomHistory.onRooms(syncRooms);
    roomHistory.onChange((room, e) => {
      if (isHerBuilt(room) && (e.kind !== 'change' || e.changes.added.length || e.changes.removed.length || e.changes.changed.length || !e.script))
        syncRooms();
    });
  })();
  return loaded;
}

export type Arranged = { ok: true; before: string[]; now: string[] } | { ok: false; error: string };

/**
 * Puts her slots in this order. A slot the user pinned stays where it is; the
 * home room stays in the dock, since its root page is where the app starts.
 */
export function arrangeDock(rooms: string[]): Arranged {
  if (new Set(rooms).size !== rooms.length) return { ok: false, error: 'A room is named twice.' };
  const unknown = rooms.filter((r) => !Object.hasOwn(ROOMS, r) || !Object.hasOwn(WORLD.rooms, r));
  if (unknown.length) return { ok: false, error: `No room ${unknown.join(', ')}.` };
  if (!rooms.includes(HOME_ROOM)) return { ok: false, error: `${HOME_ROOM} stays in the dock: the app starts there.` };
  const pinned = saved.map((s, i) => [i, s] as const).filter(([, s]) => s.pinnedBy === 'user');
  const free = rooms.filter((r) => !pinned.some(([, s]) => s.room === r));
  if (free.length + pinned.length > MAX_DOCK_SLOTS) return { ok: false, error: `At most ${MAX_DOCK_SLOTS} rooms fit in the dock.` };
  const next: SavedSlot[] = free.map((room) => ({ room }));
  for (const [i, s] of pinned) next.splice(Math.min(i, next.length), 0, s);
  const before = dockRooms();
  if (JSON.stringify(next.map((s) => s.room)) === JSON.stringify(before)) return { ok: false, error: 'The dock is already so.' };
  save(next);
  changed();
  return { ok: true, before, now: dockRooms() };
}

/** Puts a room in the first free dock slot; false when none is free. */
export function addToDock(room: string): boolean {
  if (saved.some((s) => s.room === room)) return true;
  if (saved.length >= MAX_DOCK_SLOTS) return false;
  save([...saved, { room }]);
  changed();
  return true;
}

/** Sets the dock back, for Undo; rooms that left the registry since stay out. */
export function restoreDock(rooms: string[]) {
  const next = rooms.filter((r) => Object.hasOwn(ROOMS, r)).map((room) => saved.find((s) => s.room === room) ?? { room });
  save(next);
  changed();
}
