import { deviceStore } from '../data/sqlite';
import type { RoomPackageSource } from '../engine/host/layer';
import type { RoomPackage } from '../engine/types';
import { EMPTY_ROOM, RoomHistory } from '../history/RoomHistory';
import { openBlueprint, packageFromDocument } from '../history/packages';
import { SCRIPTS_ON } from '../agent/tools/scriptSwitch';
import { namesHold } from '../checker/layer2';
import { DataError } from '../data/schema';
import { ROOMS, ROOM_PACKAGES, WORLD } from './config';

export const roomHistory = new RoomHistory(deviceStore);
const blockModes = new Map<string, boolean>();

/** The catalog follows the user's stored copy, with the bundled blueprint as its first-install default. */
export function roomUsesBlocks(id: string) {
  const known = blockModes.get(id);
  if (known !== undefined) return known;
  if (Object.hasOwn(ROOM_PACKAGES, id)) return ROOM_PACKAGES[id as keyof typeof ROOM_PACKAGES].blocks === true;
  // A room of hers nobody has opened yet.
  try { return roomHistory.existingHead(id)?.document.blocks === true; } catch { return false; }
}

/** Whether the script is hers: it differs from the one the room began with. */
export function isHerScript(room: string, script: string): boolean {
  // A room she built began with no code of its own.
  const first = Object.hasOwn(ROOM_PACKAGES, room) ? roomHistory.outcome({ room, redo: 1 }).script : EMPTY_ROOM.script;
  return first !== script;
}

/** The version whose script comes before the head's, whether the picture can stay, and whether later changes go (engine §5.4). Null when the head's script is not hers. */
export function wayBack(room: string): { version: number; keep: boolean; loses: boolean } | null {
  const { version: now, document: head } = roomHistory.head(room);
  if (!isHerScript(room, head.script)) return null;
  const first = roomHistory.history(room).find((e) => e.script && roomHistory.outcome({ room, redo: e.version }).script === head.script);
  if (!first || first.version < 2) return null;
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
    // A room she built opens from its head only; a removed one does not open.
    if (!Object.hasOwn(ROOM_PACKAGES, blueprint.id) && !roomHistory.existingHead(blueprint.id))
      throw new DataError('room_unavailable', 'This room was removed');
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

/** A room she built, for the engine: a stand-in blueprint that opens from the stored head. */
export function herBlueprint(id: string): RoomPackage | undefined {
  if (Object.hasOwn(ROOM_PACKAGES, id) || !roomHistory.existingHead(id)) return undefined;
  return packageFromDocument(id, EMPTY_ROOM);
}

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
