import { deviceStore } from '../data/sqlite';
import type { RoomPackageSource } from '../engine/host/layer';
import type { RoomPackage } from '../engine/types';
import { RoomHistory } from '../history/RoomHistory';
import { openBlueprint } from '../history/packages';
import { ROOMS, ROOM_PACKAGES, WORLD } from './config';

export const roomHistory = new RoomHistory(deviceStore);
const pageListeners = new Set<() => void>();
export function onCatalogChange(listener: () => void) {
  pageListeners.add(listener);
  return () => {
    pageListeners.delete(listener);
  };
}
export const roomSource: RoomPackageSource = {
  readArt: hash => roomHistory.readArt(hash),
  resolve(blueprint: RoomPackage) {
    const pkg = openBlueprint(roomHistory, blueprint, ROOMS[blueprint.id]?.kind !== 'her');
    const route = WORLD.rooms[pkg.id],
      pages = pkg.pages.map((p) => p.name);
    if (route && JSON.stringify(route.pages) !== JSON.stringify(pages)) {
      route.pages = pages;
      pageListeners.forEach((listener) => listener());
    }
    return pkg;
  },
  subscribe(room, changed) {
    return roomHistory.onChange((id, entry) => {
      if (id === room && entry.kind !== 'create') changed();
    });
  },
};

/** Resolve navigation (including cold links) from a previously installed head before the first page list. */
export async function prepareRoomCatalog() {
  await deviceStore.prepare?.();
  for (const id of Object.keys(ROOM_PACKAGES)) {
    try {
      const head = roomHistory.existingHead(id);
      if (head) WORLD.rooms[id].pages = head.document.pages.map((p) => p.name);
    } catch {
      // The room's own open reports its problem and offers Retry. Other rooms finish discovery.
    }
  }
}
