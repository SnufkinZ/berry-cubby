/**
 * Her memory files (design_agent §4.8), one directory per character:
 *
 *   summary.md            what she knows about the user (layer 4); written only by consolidation
 *   summary.<n>.md        the previous 5 versions
 *   sessions/<id>.md      phase-1 output per session
 *   notebook/*.md         her own notes
 *   diary/YYYY-MM-DD.md   her diary
 *   index.json            per session file: source session, generated, uses, lastUsed
 *   claims.json           phase-1 claims and the message ids they rest on
 *   status.json           how the last consolidation went
 */
import type { Clock } from '../foundation/clock';
import type { Files } from '../log/files';

export interface IndexEntry {
  session: string;
  generatedAt: string;
  uses: number;
  lastUsed?: string;
  /** Not in the summary yet. */
  unsummarized?: true;
  /** The conversation went on after it was read: read up to here (ISO time). */
  through?: string;
}

export interface Claim {
  session: string;
  text: string;
  /** Kept when the user deletes a message: she heard it all the same. */
  messages: string[];
}

/** How the last consolidation went, for the memory page. */
export interface MemoryStatus {
  doneAt?: string;
  failedAt?: string;
  error?: string;
}

export const SUMMARY_LIMIT = 8 * 1024;
const SUMMARY_VERSIONS = 5;
const NOTE_LIMIT = 32 * 1024;

export class MemoryStore {
  constructor(
    private readonly files: Files,
    /** e.g. `agent/juni/memory`. */
    readonly dir: string,
    private readonly clock: Clock,
  ) {}

  private path(rel: string) {
    return `${this.dir}/${rel}`;
  }

  // ─── summary (layer 4) ────────────────────────────────────────────────

  async summary(): Promise<string> {
    return (await this.files.read(this.path('summary.md'))) ?? '';
  }

  /** Writes a new summary, keeping the previous 5 as `summary.1.md` (newest) … `summary.5.md`. */
  async writeSummary(text: string): Promise<void> {
    const previous = await this.summary();
    if (previous) {
      for (let n = SUMMARY_VERSIONS; n > 1; n--) {
        const older = await this.files.read(this.path(`summary.${n - 1}.md`));
        if (older !== null) await this.files.write(this.path(`summary.${n}.md`), older);
      }
      await this.files.write(this.path('summary.1.md'), previous);
    }
    await this.files.write(this.path('summary.md'), clip(text, SUMMARY_LIMIT));
  }

  /** The versions before the current one, newest first. */
  async olderSummaries(): Promise<string[]> {
    const all = await Promise.all(Array.from({ length: SUMMARY_VERSIONS }, (_, i) => this.files.read(this.path(`summary.${i + 1}.md`))));
    return all.filter((text): text is string => !!text);
  }

  async status(): Promise<MemoryStatus> {
    return parseJson(await this.files.read(this.path('status.json')), {});
  }

  async setStatus(status: MemoryStatus): Promise<void> {
    await this.files.write(this.path('status.json'), JSON.stringify(status));
  }

  // ─── phase-1 session files and their index ───────────────────────────

  async index(): Promise<Record<string, IndexEntry>> {
    return parseJson(await this.files.read(this.path('index.json')), {});
  }

  private async saveIndex(index: Record<string, IndexEntry>) {
    await this.files.write(this.path('index.json'), JSON.stringify(index));
  }

  async writeSession(session: string, text: string, through?: string): Promise<void> {
    await this.files.write(this.path(`sessions/${session}.md`), text);
    const index = await this.index();
    index[session] = { session, generatedAt: this.now(), uses: index[session]?.uses ?? 0, lastUsed: index[session]?.lastUsed, unsummarized: true, ...(through && { through }) };
    await this.saveIndex(index);
  }

  /** These accounts are in the summary now. */
  async summarized(sessions: string[]): Promise<void> {
    const index = await this.index();
    for (const session of sessions) if (index[session]) delete index[session].unsummarized;
    await this.saveIndex(index);
  }

  /** The conversation is over and all of it has been read. */
  async closeSession(session: string): Promise<void> {
    const index = await this.index();
    if (!index[session]?.through) return;
    delete index[session].through;
    await this.saveIndex(index);
  }

  async readSession(session: string): Promise<string | null> {
    return this.files.read(this.path(`sessions/${session}.md`));
  }

  // ─── claims ───────────────────────────────────────────────────────────

  async claims(): Promise<Claim[]> {
    return parseJson(await this.files.read(this.path('claims.json')), []);
  }

  async saveClaims(claims: Claim[]): Promise<void> {
    await this.files.write(this.path('claims.json'), JSON.stringify(claims));
  }

  /** Replaces one session's claims. */
  async setSessionClaims(session: string, claims: Omit<Claim, 'session'>[]): Promise<void> {
    const kept = (await this.claims()).filter((c) => c.session !== session);
    await this.saveClaims([...kept, ...claims.map((c) => ({ ...c, session }))]);
  }

  async addSessionClaims(session: string, claims: Omit<Claim, 'session'>[]): Promise<void> {
    await this.saveClaims([...(await this.claims()), ...claims.map((c) => ({ ...c, session }))]);
  }

  // ─── her tools: list, read, write ────────────────────────────────────

  /** Paths her tools may see, relative to the memory directory, with a one-line description. */
  async list(): Promise<{ path: string; about: string }[]> {
    const all = await this.files.list(this.dir);
    const out: { path: string; about: string }[] = [];
    for (const full of all) {
      const rel = full.slice(this.dir.length + 1);
      if (!visible(rel)) continue;
      const text = (await this.files.read(full)) ?? '';
      out.push({ path: rel, about: firstLine(text) });
    }
    return out;
  }

  /** Reads a memory file. Reading a session file counts a use (§5.6). */
  async read(rel: string): Promise<string | null> {
    const path = safePath(rel);
    if (!path || !visible(path)) return null;
    const text = await this.files.read(this.path(path));
    const session = /^sessions\/(.+)\.md$/.exec(path)?.[1];
    if (text !== null && session) {
      const index = await this.index();
      if (index[session]) {
        index[session] = { ...index[session], uses: index[session].uses + 1, lastUsed: this.now() };
        await this.saveIndex(index);
      }
    }
    return text;
  }

  /** Her notebook only. */
  async writeNote(rel: string, content: string, mode: 'replace' | 'append'): Promise<{ ok: boolean; output: string }> {
    const path = safePath(rel);
    if (!path || !/^notebook\/[^/]+\.md$/.test(path)) {
      return { ok: false, output: 'You can only write notebook/<name>.md' };
    }
    const before = mode === 'append' ? ((await this.files.read(this.path(path))) ?? '') : '';
    const next = mode === 'append' && before ? `${before.replace(/\n*$/, '\n')}${content}` : content;
    if (next.length > NOTE_LIMIT) return { ok: false, output: `A note may hold at most ${NOTE_LIMIT} characters; split it` };
    await this.files.write(this.path(path), next);
    return { ok: true, output: `Saved ${path}` };
  }

  async writeDiary(day: string, text: string): Promise<void> {
    await this.files.write(this.path(`diary/${day}.md`), text);
  }

  async hasDiary(day: string): Promise<boolean> {
    return (await this.files.read(this.path(`diary/${day}.md`))) !== null;
  }

  async notebook(): Promise<string> {
    const paths = (await this.files.list(`${this.dir}/notebook`)).slice(0, 20);
    const parts: string[] = [];
    for (const p of paths) parts.push(`## ${p.slice(this.dir.length + 1)}\n${(await this.files.read(p)) ?? ''}`);
    return parts.join('\n\n');
  }

  private now() {
    return new Date(this.clock.now()).toISOString();
  }
}

/** Her tools see the summary, her notes, her diary and session accounts; not the tables or old versions. */
function visible(rel: string) {
  return rel === 'summary.md' || /^(notebook|diary|sessions)\/[^/]+\.md$/.test(rel);
}

/** A relative path with no `..`, no leading slash and no backslashes, or null. */
export function safePath(rel: string): string | null {
  const path = rel.trim().replace(/^\.\//, '');
  if (!path || path.startsWith('/') || path.includes('\\') || path.split('/').some((p) => p === '..' || p === '.' || p === '')) return null;
  return path;
}

function firstLine(text: string) {
  const line = text.split('\n').find((l) => l.trim()) ?? '';
  return line.replace(/^#+\s*/, '').slice(0, 120);
}

function clip(text: string, limit: number) {
  return text.length > limit ? text.slice(0, limit) : text;
}

function parseJson<T>(text: string | null, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
