/**
 * What becomes of the things she did: whether the user can still take one
 * back, and whether a stored call's target is still the one she asked about
 * (design_agent §4.5, §4.6).
 */
import type { DataStore, RecordUndo } from '../../data/store';
import type { RoomHistory } from '../../history/RoomHistory';

export type UndoAction =
  | { kind: 'record'; undo: RecordUndo }
  | { kind: 'room'; room: string; version: number }
  /** A room she built: undoing removes it; a room she removed: undoing brings it back. */
  | { kind: 'build'; room: string }
  | { kind: 'remove'; room: string }
  | { kind: 'dock'; before: string[]; now: string[] };
/** `base` 0 is a room she would build: still valid while no room has its id. */
export type ConsentTarget = { kind: 'room'; room: string; base: number } | { kind: 'record'; id: string; updatedAt: string };

/** The saved dock, as deeds need it. */
export interface DockAccess {
  rooms(): string[];
  restore(rooms: string[]): void;
}

export interface UndoState {
  state: 'open' | 'undone' | 'expired';
  /** Later changes are on top, so taking it back restores the version before it. */
  restore?: true;
}

export interface Deeds {
  /** Resolves when the store can be read; a state read earlier would look expired. */
  ready(): Promise<void>;
  undoState(action: UndoAction): UndoState;
  /** False when it can no longer be taken back. */
  undo(notice: string, action: UndoAction, restore: boolean): boolean;
  valid(target: ConsentTarget): boolean;
  onChange(listener: () => void): () => void;
}

export function createDeeds(store: DataStore, history: RoomHistory, dock?: DockAccess): Deeds {
  const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);
  const inUse = (room: string) => !!history.existingHead(room);
  const safely = <T>(read: () => T, otherwise: T): T => {
    try {
      return read();
    } catch {
      return otherwise;
    }
  };
  return {
    ready: async () => {
      await store.prepare?.();
    },
    undoState: (action) =>
      safely((): UndoState => {
        if (action.kind === 'record') return { state: store.record(action.undo.id)?.updatedAt === action.undo.updatedAt ? 'open' : 'expired' };
        if (action.kind === 'build') return { state: inUse(action.room) ? 'open' : 'undone' };
        if (action.kind === 'remove') return { state: inUse(action.room) ? 'undone' : 'open' };
        if (action.kind === 'dock') {
          const now = dock?.rooms() ?? [];
          return { state: same(now, action.now) ? 'open' : same(now, action.before) ? 'undone' : 'expired' };
        }
        const { room, version } = action;
        if (history.canUndo(room) === version) return { state: 'open' };
        // An undo copies the version before the one it reverses; a redo copies that one back.
        const last = history.history(room, version).findLast((e) => (e.kind === 'undo' && e.source === version - 1) || (e.kind === 'redo' && e.source === version));
        if (last?.kind === 'undo') return { state: 'undone' };
        return version > 1 ? { state: 'open', restore: true } : { state: 'expired' };
      }, { state: 'expired' }),
    undo: (notice, action, restore) =>
      safely(() => {
        if (action.kind === 'record') return store.takeBack({ key: `${notice}:back`, undo: action.undo }).ok;
        if (action.kind === 'build') return history.removeRoom(action.room).ok;
        if (action.kind === 'remove') return history.bringBack(action.room).ok;
        if (action.kind === 'dock') {
          if (!dock) return false;
          dock.restore(action.before);
          return true;
        }
        const { room, version } = action;
        const request = history.requestId();
        return restore
          ? history.restore({ room, request, to: { version: version - 1 } }).ok
          : history.undo({ room, request, actor: 'user', size: 'small', base: history.head(room).version, expect: version }).ok;
      }, false),
    valid: (target) =>
      safely(() => {
        if (target.kind === 'room' && target.base === 0) return !inUse(target.room);
        if (target.kind === 'room') return history.head(target.room).version === target.base;
        const record = store.record(target.id);
        return !!record && record.deletedAt === null && record.updatedAt === target.updatedAt;
      }, false),
    onChange(listener) {
      const heard = () => listener();
      store.listeners.add(heard);
      const off = history.onChange(heard);
      const offRooms = history.onRooms(heard);
      return () => {
        store.listeners.delete(heard);
        off();
        offRooms();
      };
    },
  };
}
