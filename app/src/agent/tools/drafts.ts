/**
 * Drafts of room changes (design_agent §4.5): one per room, kept on the device
 * until it is put in place. Nothing here touches a room.
 */
import type { PatchOp } from '../../blocks/overlay';

/** One patch: every call of a draft shares its id, so `new.1` stays the same thing. */
export interface Draft {
  id: string;
  base: number;
  ops: PatchOp[];
  tells?: string;
  /** The calls already in it: a call run again after a restart adds nothing. */
  calls: string[];
}
/** What a call that uses the draft puts in place, fixed when it first runs. */
export type Use = Pick<Draft, 'id' | 'base' | 'ops' | 'tells'>;
export interface RoomDrafts {
  draft?: Draft;
  /** By call. Only the latest few matter. */
  uses: Record<string, Use>;
}
export interface DraftStore {
  read(room: string): Promise<RoomDrafts>;
  write(room: string, drafts: RoomDrafts): Promise<void>;
}
const KEPT_USES = 8;

export function draftStore(files: { read(path: string): Promise<string | null>; write(path: string, text: string): Promise<void> }): DraftStore {
  const path = (room: string) => `agent/drafts/${room}.json`;
  return {
    async read(room) {
      try {
        const saved = JSON.parse((await files.read(path(room))) ?? 'null');
        if (saved && typeof saved.uses === 'object') return saved;
      } catch {
        // A draft that cannot be read is gone; the room itself is untouched.
      }
      return { uses: {} };
    },
    write: (room, drafts) => files.write(path(room), JSON.stringify({
      ...drafts, uses: Object.fromEntries(Object.entries(drafts.uses).slice(-KEPT_USES)),
    })),
  };
}

/** Adds ops to a draft's. The last script is the whole script, so an earlier one goes. */
export function joinOps(before: readonly PatchOp[], more: readonly PatchOp[]): PatchOp[] {
  const script = more.some((op) => op.op === 'script');
  return [...before.filter((op) => !(script && op.op === 'script')), ...more];
}

/** The same ops under another patch id: the old one was asked about or is in place. */
export function renamed(ops: readonly PatchOp[], from: string, to: string): PatchOp[] {
  return JSON.parse(JSON.stringify(ops).split(`u.${from}.`).join(`u.${to}.`));
}
