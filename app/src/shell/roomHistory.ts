import { deviceStore } from '../data/sqlite';
import type { RoomPackageSource } from '../engine/host/layer';
import type { RoomBlueprint, RoomPackage } from '../engine/types';
import { EMPTY_ROOM, RoomHistory } from '../history/RoomHistory';
import { blueprintDocument, openBlueprint, packageFromDocument } from '../history/packages';
import { SCRIPTS_ON } from '../agent/tools/scriptSwitch';
import { namesHold } from '../checker/layer2';
import { renewed } from '../history/renew';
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

const isBundled = (room: string): room is keyof typeof ROOM_PACKAGES => Object.hasOwn(ROOM_PACKAGES, room);

/** Whether the script is hers: not one the app itself gave the room, at first or with a new shape. */
export function isHerScript(room: string, script: string): boolean {
  // A room she built began with no code of its own.
  return isBundled(room) ? !roomHistory.officialScripts(room).includes(script) : EMPTY_ROOM.script !== script;
}

/** What an official room can do about the app's newest shape of it (design_patch_log §5.9). */
export type NewShape =
  /** There is one; `left` things that were added cannot come along. */
  | { state: 'offered'; left: number }
  /** Her code runs the room, and the new shape would come with the app's. */
  | { state: 'hers' }
  /** It has it. `back` brings the room as it was before; `loses` says that later changes would go with it. */
  | { state: 'taken'; back: number; loses: boolean }
  | null;

function planned(room: string) {
  if (!isBundled(room)) return null;
  const head = roomHistory.existingHead(room), origin = head && roomHistory.origin(room);
  if (!head || !origin) return null;
  const pkg: RoomBlueprint = ROOM_PACKAGES[room];
  if (origin.hash === pkg.hash) return { head, origin, pkg, next: null };
  const blueprint = blueprintDocument(pkg);
  return { head, origin, pkg, next: { blueprint, ...renewed(origin.document, head.document, blueprint, namesHold) } };
}

export function newShape(room: string): NewShape {
  const plan = planned(room);
  if (!plan) return null;
  if (plan.next) return isHerScript(room, plan.head.document.script) ? { state: 'hers' } : { state: 'offered', left: plan.next.left };
  const { version } = plan.origin;
  return version > 1 ? { state: 'taken', back: version, loses: roomHistory.canUndo(room) !== version } : null;
}
export function takeNewShape(room: string): boolean {
  const plan = planned(room);
  if (!plan?.next || isHerScript(room, plan.head.document.script)) return false;
  return roomHistory.renew({
    room, request: roomHistory.requestId(), base: plan.head.version, document: plan.next.document,
    blueprint: { id: room, hash: plan.pkg.hash, document: plan.next.blueprint },
  }).ok;
}
/** The room as it was before its new shape. What was changed after it goes too, and stays in the history. */
export function leaveNewShape(room: string): boolean {
  const shape = newShape(room);
  if (shape?.state !== 'taken') return false;
  const request = roomHistory.requestId();
  return (shape.loses
    ? roomHistory.restore({ room, request, to: { version: shape.back - 1 } })
    : roomHistory.undo({ room, request, actor: 'user', size: 'small', base: roomHistory.head(room).version, expect: shape.back })).ok;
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
