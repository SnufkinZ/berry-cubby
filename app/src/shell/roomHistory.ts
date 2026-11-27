import { deviceStore } from '../data/sqlite';
import type { RoomPackageSource } from '../engine/host/layer';
import type { RoomPackage } from '../engine/types';
import { RoomHistory } from '../history/RoomHistory';
import { openBlueprint } from '../history/packages';
import { ROOMS, ROOM_PACKAGES, WORLD } from './config';

export const roomHistory = new RoomHistory(deviceStore);
const blockModes = new Map<string, boolean>();
// The first block Today predates clear="chrome". Its saved copies keep the
// Add form usable without rewriting their blueprint, edits or history.
const TODAY_BEFORE_CHROME = '442f9efef3af0ec1cfa374045dc5c5d35af86550d075105c054aeede5e5c730d';
let legacyToday = false;

export function needsLegacyTopClearance(room: string, page: string | undefined) {
  return room === 'today' && page === 'add' && legacyToday;
}

/** The catalog follows the user's stored copy, with the bundled blueprint as its first-install default. */
export function roomUsesBlocks(id: string) {
  return blockModes.get(id) ?? ROOM_PACKAGES[id as keyof typeof ROOM_PACKAGES]?.blocks === true;
}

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
    const blocks = pkg.blocks === true;
    if (route && (JSON.stringify(route.pages) !== JSON.stringify(pages) || roomUsesBlocks(pkg.id) !== blocks)) {
      route.pages = pages;
      blockModes.set(pkg.id, blocks);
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
      if (id === 'today') legacyToday = !!head && roomHistory.blueprintHash(id) === TODAY_BEFORE_CHROME;
      if (head) {
        WORLD.rooms[id].pages = head.document.pages.map((p) => p.name);
        blockModes.set(id, head.document.blocks === true);
      }
    } catch {
      // The room's own open reports its problem and offers Retry. Other rooms finish discovery.
    }
  }
}
