/**
 * Rotating backups of the whole database (docs/design_data_layer.md §5.11).
 * Rooms' code never reaches them.
 */
import { DataError } from './schema';
import type { Entry } from './catalog';
import type { DataStore, StoredRecord } from './store';

export type BackupTag = 'change' | 'day' | 'week' | 'month';
/** How many backups each tag keeps; a backup stays while any tag keeps it. */
export const KEEP: Record<BackupTag, number> = { change: 20, day: 14, week: 8, month: 12 };

export interface BackupInfo {
  id: string;
  time: string;
  /** The state it holds: equal keys are equal data. */
  key: string;
  tags: BackupTag[];
  size: number;
}
export interface OpenCopy {
  /** Throws when the copy is damaged. */
  verify(): Promise<void>;
  records(): Promise<StoredRecord[]>;
  /** Her types as the copy holds them. */
  types?(): Promise<Entry[]>;
  close(): Promise<void>;
}
export interface BackupVault {
  list(): Promise<BackupInfo[]>;
  /** Adds the backup and drops the others in one transaction. */
  put(info: BackupInfo, bytes: Uint8Array, drop: string[]): Promise<void>;
  tag(id: string, tags: BackupTag[]): Promise<void>;
  bytes(id: string): Promise<Uint8Array | null>;
}
export interface BackupSources {
  vault(): Promise<BackupVault>;
  copy(): Promise<Uint8Array>;
  open(bytes: Uint8Array): Promise<OpenCopy>;
  store: DataStore;
  clock?: () => Date;
}

const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The Monday the local day belongs to. */
const weekOf = (d: Date) => dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)));
const PERIOD: Record<Exclude<BackupTag, 'change'>, (d: Date) => string> = { day: dayOf, week: weekOf, month: (d) => dayOf(d).slice(0, 7) };

/** The ids no tag keeps any more. */
export function expired(list: BackupInfo[]): string[] {
  const kept = new Set<string>();
  const newest = [...list].sort((a, b) => (a.time < b.time ? 1 : -1));
  for (const tag of Object.keys(KEEP) as BackupTag[])
    newest.filter((b) => b.tags.includes(tag)).slice(0, KEEP[tag]).forEach((b) => kept.add(b.id));
  return list.filter((b) => !kept.has(b.id)).map((b) => b.id);
}

export type RestoreResult = { ok: true; restored: number } | { ok: false; reason: 'no-backup' | 'unknown' | 'damaged' } | { ok: false; reason: 'taken'; detail: string };

export class Backups {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private s: BackupSources) {}

  private serial<T>(action: () => Promise<T>): Promise<T> {
    const next = this.queue.then(action, action);
    this.queue = next.catch(() => {});
    return next;
  }
  private now() { return this.s.clock?.() ?? new Date(); }

  list(): Promise<BackupInfo[]> {
    return this.serial(async () => (await (await this.s.vault()).list()).sort((a, b) => (a.time < b.time ? 1 : -1)));
  }

  /** The daily, weekly and monthly backups due now. False when one could not be made. */
  periodic(): Promise<boolean> {
    return this.serial(async () => {
      try {
        const now = this.now();
        const list = await (await this.s.vault()).list();
        const due = (Object.keys(PERIOD) as (keyof typeof PERIOD)[])
          .filter((tag) => !list.some((b) => b.tags.includes(tag) && PERIOD[tag](new Date(b.time)) === PERIOD[tag](now)));
        return !due.length || await this.make(due);
      } catch {
        return false;
      }
    });
  }
  /** Before anything that could lose data on a large scale. Callers stop when it is false. */
  before(): Promise<boolean> {
    return this.serial(() => this.make(['change']));
  }

  private async make(tags: BackupTag[]): Promise<boolean> {
    try {
      await this.s.store.prepare?.();
      const vault = await this.s.vault();
      const list = await vault.list();
      const key = this.s.store.stateKey();
      const latest = [...list].sort((a, b) => (a.time < b.time ? 1 : -1))[0];
      // Unchanged data makes no new copy. A period's tag moves only to a backup of that period.
      if (latest?.key === key && tags.every((t) => t === 'change' || PERIOD[t](new Date(latest.time)) === PERIOD[t](this.now()))) {
        await vault.tag(latest.id, [...new Set([...latest.tags, ...tags])]);
        return true;
      }
      const bytes = await this.s.copy();
      const copy = await this.s.open(bytes);
      try {
        await copy.verify();
      } finally {
        await copy.close();
      }
      const time = this.now().toISOString();
      const info: BackupInfo = { id: `${time}-${Math.random().toString(36).slice(2, 8)}`, time, key, tags, size: bytes.length };
      await vault.put(info, bytes, expired([...list, info]));
      return true;
    } catch (error) {
      console.warn('Backup failed', error instanceof Error ? error.message : error);
      return false;
    }
  }

  /** The records a backup holds. */
  async read(id: string): Promise<StoredRecord[] | null> {
    return (await this.copy(id))?.records ?? null;
  }
  /** The records and types a backup holds. */
  async copy(id: string): Promise<{ records: StoredRecord[]; types: Entry[] } | null> {
    const bytes = await (await this.s.vault()).bytes(id);
    if (!bytes) return null;
    const copy = await this.s.open(bytes);
    try {
      await copy.verify();
      return { records: await copy.records(), types: (await copy.types?.()) ?? [] };
    } finally {
      await copy.close();
    }
  }

  /** Brings records back as the backup holds them. Records it does not hold stay as they are. */
  restore(r: { backup: string; actor: 'user' | 'her'; type?: string; id?: string }): Promise<RestoreResult> {
    return this.serial(async () => {
      let held: Awaited<ReturnType<Backups['copy']>>;
      try {
        held = await this.copy(r.backup);
      } catch {
        return { ok: false, reason: 'damaged' };
      }
      if (!held) return { ok: false, reason: 'unknown' };
      const found = held.records;
      // A type is named as the backup names it; its definition comes back with it when the store no longer has it.
      const entry = r.type === undefined ? undefined : held.types.find((t) => t.name === r.type);
      const typeId = entry?.id ?? r.type;
      if (!(await this.make(['change']))) return { ok: false, reason: 'no-backup' };
      if (entry) {
        try {
          this.s.store.bringBackType(entry, r.actor);
        } catch (e) {
          if (e instanceof DataError && e.code === 'data_rejected') return { ok: false, reason: 'taken', detail: e.message };
          throw e;
        }
      }
      const wanted = found.filter((x) => (typeId === undefined || x.type === typeId) && (r.id === undefined || x.id === r.id)
        // What the backup already held as removed is not taken away again.
        && x.deletedAt === null);
      if (r.id !== undefined && !wanted.length) return { ok: false, reason: 'unknown' };
      try {
        return { ok: true, restored: this.s.store.setRecords(wanted, r.actor) };
      } catch (e) {
        if (e instanceof DataError && e.code === 'data_rejected') return { ok: false, reason: 'damaged' };
        throw e;
      }
    });
  }
}
