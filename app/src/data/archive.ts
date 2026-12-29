/**
 * Everything the app keeps, in one file the user holds (docs/design_data_layer.md §5.12):
 * the database, her files (chats, memory, diary) and the settings. API keys
 * live in the OS secure store and never reach it.
 *
 * A restore replaces everything, so it never runs under a live app: the
 * checked file is staged, the app starts again, and `apply` puts it in place
 * before anything is opened. Stopped halfway, it runs again from the start;
 * failing, it puts back the files, settings and database it found, whichever
 * way it was going.
 */
import { safePath } from '../agent/memory/store';

const FORMAT = 'berrycubby-archive';
const VERSION = 1;

export interface Kept {
  files: Record<string, string>;
  settings: Record<string, string>;
}
export interface Archive extends Kept {
  createdAt: string;
  database: Uint8Array;
}
export type ArchiveProblem = 'not-ours' | 'newer' | 'damaged';
export class ArchiveError extends Error {
  constructor(readonly problem: ArchiveProblem) {
    super(`archive: ${problem}`);
  }
}

/** Settings that belong to this device or this run, not to the user. */
const DEVICE_ONLY = /^berrycubby\.(file:|key\.|profile$|openKey$|demo|home$|notifications\.ledger$|trustedAddresses$|promptEdits$|debug$|folderCheck$|blackBox$|thoughts$)/;
export const travels = (key: string) => key.startsWith('berrycubby.') && !DEVICE_ONLY.test(key);
const goodPath = (path: string) => path.startsWith('agent/') && safePath(path) === path;

export function packArchive(a: Archive): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, createdAt: a.createdAt, files: a.files, settings: a.settings, database: toBase64(a.database) });
}

/** Checks everything but the database itself, which only SQLite can. */
export function readArchive(text: string): Archive {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // Ours, cut short, or something else altogether.
    throw new ArchiveError(text.startsWith(`{"format":"${FORMAT}"`) ? 'damaged' : 'not-ours');
  }
  if (raw?.format !== FORMAT || typeof raw.version !== 'number') throw new ArchiveError('not-ours');
  if (raw.version > VERSION) throw new ArchiveError('newer');
  // Files made before the debug switch stayed on its device may carry it.
  if (raw.settings && typeof raw.settings === 'object') delete (raw.settings as Record<string, unknown>)['berrycubby.debug'];
  const texts = (v: unknown, ok: (key: string) => boolean): v is Record<string, string> =>
    !!v && typeof v === 'object' && !Array.isArray(v) && Object.entries(v).every(([k, x]) => typeof x === 'string' && ok(k));
  if (!texts(raw.files, goodPath) || !texts(raw.settings, travels) || typeof raw.database !== 'string' || !raw.database ||
      typeof raw.createdAt !== 'string' || Number.isNaN(Date.parse(raw.createdAt))) throw new ArchiveError('damaged');
  return { createdAt: raw.createdAt, files: raw.files, settings: raw.settings, database: fromBase64(raw.database) };
}

// ─── restoring ──────────────────────────────────────────────────────────────

export interface ArchiveSources {
  /** Small durable values outside the main database, so they survive its replacement. */
  notes: { get(key: string): Promise<string | null>; /** All in one transaction; null removes. */ write(values: Record<string, string | null>): Promise<void> };
  database: {
    copy(): Promise<Uint8Array>;
    /** Throws an ArchiveError when this app cannot open it. */
    check(bytes: Uint8Array): Promise<void>;
    /** The file in use, and the one to open from the next start on. */
    name(): Promise<string>;
    use(name: string): Promise<void>;
    /** Writes a new database file and returns its name. */
    write(bytes: Uint8Array): Promise<string>;
    drop(name: string): Promise<void>;
  };
  /** Reads and replaces all of it. */
  kept: { read(): Promise<Kept>; replace(next: Kept): Promise<void> };
  /** The files as they leave the device: without the words of deleted messages. */
  outgoing(files: Kept['files']): Kept['files'];
  now(): Date;
}

/** What was here before a restore, or before going back. */
interface Before extends Kept {
  /** The staged change it was taken for. */
  of: string;
  database: string;
}
type Staged = { id: string; kind: 'restore'; text: string } | { id: string; kind: 'back' };
/** 'stuck': it failed and the old data could not be put back yet, so the app must not open; the next `apply` tries again. */
export type RestoreOutcome = 'none' | 'done' | 'failed' | 'stuck';

const STAGED = 'restore.staged';
const BEFORE = 'restore.before';
/** What a change under way found, to put back if it fails. */
const FOUND = 'restore.found';
const RESULT = 'restore.result';

export class Archiver {
  constructor(private readonly s: ArchiveSources) {}

  async export(): Promise<string> {
    const database = await this.s.database.copy();
    await this.s.database.check(database);
    const { files, settings } = await this.s.kept.read();
    return packArchive({ createdAt: this.s.now().toISOString(), database, files: this.s.outgoing(files), settings });
  }

  /** Throws an ArchiveError when the file cannot be restored here. Nothing has changed yet. */
  async inspect(text: string): Promise<Archive> {
    const archive = readArchive(text);
    await this.s.database.check(archive.database);
    return archive;
  }

  /** The file takes effect at the next start. */
  async stage(text: string): Promise<void> {
    await this.inspect(text);
    await this.put({ id: this.s.now().toISOString(), kind: 'restore', text });
  }

  /** Back to what was here before the last restore, at the next start. */
  async stageBack(): Promise<void> {
    if (await this.hasBefore()) await this.put({ id: this.s.now().toISOString(), kind: 'back' });
  }
  hasBefore = async () => (await this.s.notes.get(BEFORE)) !== null;

  /** How the last restore went, until it is dismissed. */
  result = async () => (await this.s.notes.get(RESULT)) as 'done' | 'failed' | null;
  dismiss = () => this.s.notes.write({ [RESULT]: null });

  /** At start, before anything reads the user's data. The app starts again after 'done'. */
  async apply(): Promise<RestoreOutcome> {
    const saved = await this.s.notes.get(STAGED);
    if (!saved) return 'none';
    const staged = JSON.parse(saved) as Staged;
    const database = this.s.database;
    let found: Before | null = null;
    let written: string | null = null;
    try {
      found = await this.record(FOUND);
      // A second try keeps the first one's record: the files may be half replaced by now.
      if (found?.of !== staged.id) {
        found = { of: staged.id, database: await database.name(), ...(await this.s.kept.read()) };
        await this.s.notes.write({ [FOUND]: JSON.stringify(found) });
      }
      const before = await this.record(BEFORE);
      let next: Kept & { name: string };
      if (staged.kind === 'back') {
        if (!before) throw new Error('nothing to go back to');
        next = { ...before, name: before.database };
      } else {
        const archive = await this.inspect(staged.text);
        written = await database.write(archive.database);
        next = { ...archive, name: written };
      }
      await this.s.kept.replace(next);
      await database.use(next.name);
      await this.s.notes.write({ [BEFORE]: staged.kind === 'back' ? null : JSON.stringify(found), [FOUND]: null, [STAGED]: null, [RESULT]: 'done' });
      // Only now is a database nobody can come back to let go.
      const spare = staged.kind === 'back' ? found.database : before?.database;
      if (spare && spare !== next.name && (staged.kind === 'back' || spare !== found.database)) await database.drop(spare);
      return 'done';
    } catch (error) {
      console.warn('[restore] failed', error instanceof Error ? error.message : error);
      try {
        if (found?.of === staged.id) {
          await this.s.kept.replace(found);
          await database.use(found.database);
        }
        await this.s.notes.write({ [FOUND]: null, [STAGED]: null, [RESULT]: 'failed' });
      } catch (again) {
        console.warn('[restore] the old data is not back yet', again instanceof Error ? again.message : again);
        return 'stuck';
      }
      if (written) await database.drop(written);
      return 'failed';
    }
  }

  private async record(key: string): Promise<Before | null> {
    const saved = await this.s.notes.get(key);
    return saved ? (JSON.parse(saved) as Before) : null;
  }
  private put = (staged: Staged) => this.s.notes.write({ [STAGED]: JSON.stringify(staged) });
}

// ─── base64 ─────────────────────────────────────────────────────────────────

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let part = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    part += DIGITS[n >> 18] + DIGITS[(n >> 12) & 63] + (i + 1 < bytes.length ? DIGITS[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? DIGITS[n & 63] : '=');
    if (part.length >= 8192) {
      parts.push(part);
      part = '';
    }
  }
  parts.push(part);
  return parts.join('');
}

const VALUES = new Uint8Array(128).fill(255);
for (let i = 0; i < DIGITS.length; i++) VALUES[DIGITS.charCodeAt(i)] = i;

export function fromBase64(text: string): Uint8Array {
  const length = text.endsWith('==') ? text.length - 2 : text.endsWith('=') ? text.length - 1 : text.length;
  if (text.length % 4) throw new ArchiveError('damaged');
  const out = new Uint8Array(Math.floor((length * 3) / 4));
  let bits = 0;
  let held = 0;
  let at = 0;
  for (let i = 0; i < length; i++) {
    const v = VALUES[text.charCodeAt(i)] ?? 255;
    if (v === 255) throw new ArchiveError('damaged');
    bits = (bits << 6) | v;
    held += 6;
    if (held >= 8) {
      held -= 8;
      out[at++] = (bits >> held) & 255;
    }
  }
  return out;
}
