import { deviceStore } from '../data/sqlite';
import type { RoomPackageSource } from '../engine/host/layer';
import type { RoomPackage } from '../engine/types';
import { RoomHistory } from '../history/RoomHistory';
import { openBlueprint } from '../history/packages';
import { SCRIPTS_ON } from '../agent/tools/scriptSwitch';
import { namesHold } from '../checker/layer2';
import { DataError } from '../data/schema';
import { ROOMS, ROOM_PACKAGES, WORLD } from './config';

export const roomHistory = new RoomHistory(deviceStore);
const blockModes = new Map<string, boolean>();

/** The catalog follows the user's stored copy, with the bundled blueprint as its first-install default. */
export function roomUsesBlocks(id: string) {
  return blockModes.get(id) ?? ROOM_PACKAGES[id as keyof typeof ROOM_PACKAGES]?.blocks === true;
}

/** Whether the script is hers: it differs from the one the room began with. */
export function isHerScript(room: string, script: string): boolean {
  return roomHistory.outcome({ room, redo: 1 }).script !== script;
}

/** The version whose script comes before the head's, whether the picture can stay, and whether later changes go (engine §5.4). Null when the head's script is not hers. */
export function wayBack(room: string): { version: number; keep: boolean; loses: boolean } | null {
  const { version: now, document: head } = roomHistory.head(room);
  if (!isHerScript(room, head.script)) return null;
  const first = roomHistory.history(room).find((e) => e.script && roomHistory.outcome({ room, redo: e.version }).script === head.script);
  if (!first) return null;
  const version = first.version - 1;
  const { script } = roomHistory.outcome({ room, redo: version });
  const keep = namesHold({ ...head, script });
  return { version, keep, loses: !keep && now > first.version };
}
export function goBack(room: string, { version, keep }: { version: number; keep: boolean }): boolean {
  return roomHistory.restore({ room, request: roomHistory.requestId(), to: keep ? { code: version } : { version } }).ok;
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
    if (!SCRIPTS_ON && isHerScript(pkg.id, pkg.script)) throw new DataError('room_unavailable', 'Her scripts are off on this device');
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
      if (head) {
        WORLD.rooms[id].pages = head.document.pages.map((p) => p.name);
        blockModes.set(id, head.document.blocks === true);
      }
    } catch {
      // The room's own open reports its problem and offers Retry. Other rooms finish discovery.
    }
  }
}
