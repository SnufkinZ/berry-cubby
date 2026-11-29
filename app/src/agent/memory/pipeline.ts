/**
 * The memory pipeline (design_agent §5.6), Codex's two phases run in the
 * foreground app:
 *
 * - phase 1, per ended session: a faithful account, a one-line recap and
 *   claims that list the message ids they rest on;
 * - phase 2, consolidation: a new `summary.md` from the old one, the new
 *   accounts and the claims that lost all their messages to deletion;
 * - the diary: on the first open of a day that follows a day with sessions.
 *
 * It never blocks a turn. Failures are retried at the next trigger and
 * never surface in chat (§7).
 */
import type { Clock } from '../foundation/clock';
import { lineAt, readMessages, sessionEnded, type LogLine, type SessionLog, type SessionRef } from '../log/sessionLog';
import type { ModelProfile } from '../model/client';
import type { Item, ModelAdapter, ModelRequest } from '../model/types';
import { CONSTITUTION, personaLayer, type Character } from '../prompts';
import { SUMMARY_LIMIT, type Claim, type IndexEntry, type MemoryStore } from './store';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const FORGET_DAYS = 90;

export interface PipelineOptions {
  log: SessionLog;
  store: MemoryStore;
  client: ModelAdapter;
  profile: () => ModelProfile;
  character: Character;
  clock: Clock;
  /** The session the conversation is in now, never processed. */
  currentSession: () => string | null;
  /** Called after `summary.md` changes, to refresh layer 4. */
  onSummary?: (summary: string) => void;
}

export interface Phase1Output {
  account: string;
  recap: string;
  claims: { text: string; messages: string[] }[];
}

export class MemoryPipeline {
  private running: Promise<void> | null = null;
  private lastRun = -Infinity;
  /** Ended sessions to regenerate after a deletion. */
  private readonly stale = new Set<string>();

  constructor(private readonly o: PipelineOptions) {}

  /** `app-opened`, or a turn that opened a new session (§5.6). At most once per hour. */
  trigger(force = false): Promise<void> {
    if (this.running) return this.running;
    if (!force && this.o.clock.now() - this.lastRun < HOUR) return Promise.resolve();
    this.lastRun = this.o.clock.now();
    this.running = this.run()
      .catch((error) => console.warn('[memory] pipeline failed; it runs again at the next trigger', error))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  /** Message deletions (§5.6 "Deletion"): lose claims, regenerate affected accounts, consolidate. */
  async deleted(ids: string[], ref: SessionRef): Promise<void> {
    await this.o.store.markLost(new Set(await this.allDeleted(ref, ids)));
    if (await this.o.store.readSession(ref.session)) this.stale.add(ref.session);
    if (this.running) await this.running;
    await this.trigger(true);
  }

  private async allDeleted(ref: SessionRef, ids: string[]) {
    const lines = await this.o.log.read(ref);
    return [...ids, ...lines.flatMap((line) => (line.t === 'deleted' ? line.ids : []))];
  }

  async run(): Promise<void> {
    const changed = await this.phase1();
    const lost = (await this.o.store.claims()).filter((c) => c.lost);
    if (changed.length || lost.length) await this.phase2(changed, lost);
    await this.diary();
  }

  // ─── phase 1 ────────────────────────────────────────────────────────────

  private async phase1(): Promise<string[]> {
    const index = await this.o.store.index();
    const changed: string[] = [];
    for (const ref of await this.endedSessions()) {
      const regenerate = this.stale.has(ref.session);
      if (index[ref.session] && !regenerate) continue;
      const lines = await this.o.log.read(ref);
      const transcript = transcriptOf(lines);
      this.stale.delete(ref.session);
      if (!transcript.ids.size) {
        // Nothing left: the session loses its file (§5.6 "Deletion").
        if (index[ref.session]) await this.o.store.removeSession(ref.session);
        await this.o.store.setSessionClaims(ref.session, []);
        changed.push(ref.session);
        continue;
      }
      const output = await this.extract(transcript.text, transcript.ids);
      await this.o.store.writeSession(ref.session, sessionFile(ref, output));
      await this.o.store.setSessionClaims(ref.session, output.claims);
      changed.push(ref.session);
    }
    return changed;
  }

  private async extract(transcript: string, ids: Set<string>): Promise<Phase1Output> {
    const text = await this.ask(this.o.profile().aux, PHASE1_INSTRUCTIONS, transcript);
    const output = parsePhase1(text);
    // Claims may only rest on messages that exist in this session.
    output.claims = output.claims
      .map((c) => ({ text: c.text, messages: c.messages.filter((id) => ids.has(id)) }))
      .filter((c) => c.text && c.messages.length);
    return output;
  }

  private async endedSessions(): Promise<SessionRef[]> {
    const sessions = await this.o.log.sessions();
    const current = this.o.currentSession();
    const out: SessionRef[] = [];
    for (const [i, ref] of sessions.entries()) {
      if (ref.session === current) continue;
      if (i < sessions.length - 1) {
        out.push(ref);
        continue;
      }
      const lines = await this.o.log.read(ref);
      const lastAt = lines.map(lineAt).filter(Boolean).at(-1);
      if (lastAt && sessionEnded(Date.parse(lastAt), this.o.clock.now())) out.push(ref);
    }
    return out;
  }

  // ─── phase 2 ────────────────────────────────────────────────────────────

  private async phase2(changed: string[], lost: Claim[]): Promise<void> {
    const store = this.o.store;
    const index = await store.index();
    const now = this.o.clock.now();
    const fresh: string[] = [];
    for (const session of changed) {
      const file = await store.readSession(session);
      if (file) fresh.push(`### sessions/${session}.md\n${file}`);
    }
    const ranked = rank(Object.values(index), now)
      .map((e) => `- sessions/${e.session}.md (uses ${e.uses}${e.lastUsed ? `, last used ${e.lastUsed.slice(0, 10)}` : ''})`)
      .join('\n');
    const input = [
      `## Current summary.md\n${(await store.summary()) || '(empty)'}`,
      `## New accounts\n${fresh.join('\n\n') || '(none)'}`,
      `## Claims to remove (their messages were deleted by the user)\n${lost.map((c) => `- "${c.text}"`).join('\n') || '(none)'}`,
      `## Session files by importance\n${ranked || '(none)'}`,
    ].join('\n\n');
    const summary = (await this.ask(this.o.profile().main, PHASE2_INSTRUCTIONS, input)).trim();
    if (!summary) throw new Error('Consolidation returned nothing');
    await store.writeSummary(summary.slice(0, SUMMARY_LIMIT));
    // Lost claims are handled once; drop them from the table.
    if (lost.length) await store.saveClaims((await store.claims()).filter((c) => !c.lost));
    this.o.onSummary?.(await store.summary());
  }

  // ─── diary ──────────────────────────────────────────────────────────────

  private async diary(): Promise<void> {
    const today = localDay(this.o.clock.now());
    const index = await this.o.store.index();
    const byDay = new Map<string, SessionRef[]>();
    for (const ref of await this.o.log.sessions()) {
      const day = localDay(Date.parse(ref.startedAt));
      if (day < today) byDay.set(day, [...(byDay.get(day) ?? []), ref]);
    }
    const day = [...byDay.keys()].sort().at(-1);
    if (!day || (await this.o.store.hasDiary(day))) return;
    const refs = byDay.get(day)!;
    if (refs.some((r) => !index[r.session])) return; // wait for phase 1
    const recaps: string[] = [];
    for (const r of refs) {
      const file = await this.o.store.readSession(r.session);
      if (file) recaps.push(file.split('\n')[0].replace(/^#+\s*/, ''));
    }
    if (!recaps.length) return;
    const notebook = await this.o.store.notebook();
    const input = `Day: ${day}\n\nWhat happened, session by session:\n${recaps.map((r) => `- ${r}`).join('\n')}\n\nYour notebook:\n${notebook || '(empty)'}`;
    const text = await this.ask(this.o.profile().main, DIARY_INSTRUCTIONS, input, true);
    if (text.trim()) await this.o.store.writeDiary(day, text.trim());
  }

  // ─── one request ────────────────────────────────────────────────────────

  private async ask(model: string, instructions: string, input: string, inCharacter = false): Promise<string> {
    const meta: Item['meta'] = { turn: 'memory', at: new Date(this.o.clock.now()).toISOString(), source: 'system' };
    const req: ModelRequest = {
      model,
      layers: {
        constitution: inCharacter ? CONSTITUTION : instructions,
        persona: inCharacter ? personaLayer(this.o.character) : '',
        manual: '',
        known: inCharacter ? instructions : '',
      },
      history: [{ type: 'message', role: 'user', text: input, meta }],
      tools: [],
      toolChoice: 'none',
      effort: 'low',
      cacheKey: `berrycubby:memory:${this.o.character.id}`,
      maxOutputTokens: 4096,
    };
    let text = '';
    for await (const event of this.o.client.stream(req, new AbortController().signal)) {
      if (event.kind === 'message') text += (text ? '\n\n' : '') + event.text;
    }
    return text;
  }
}

// ─── prompts ────────────────────────────────────────────────────────────────

export const PHASE1_INSTRUCTIONS = `You read one conversation between a user and their companion ("You") and write what is worth remembering. Each line starts with the message id in brackets.

Rules:
- Keep the user's own words apart from the companion's guesses and suggestions.
- Keep a stated preference only as broad as the user stated it.
- Record promises and open threads.
- Never invent anything.
- Leave out anything said about a third party that the user asked to keep private.

Answer with JSON only, no prose around it:
{"account": "a faithful account of the conversation, a few short paragraphs", "recap": "one sentence: when this conversation matters", "claims": [{"text": "one fact about the user, their plans or requests", "messages": ["the ids of the messages it rests on"]}]}`;

export const PHASE2_INSTRUCTIONS = `You maintain summary.md: what a companion knows about the user. You get the current summary.md, new accounts of conversations, claims to remove, and the session files ranked by importance.

Write the new summary.md, at most 8 KB, in Markdown with exactly these sections:
## About you
## What you've asked of me
## Open threads
## Our history

Rules:
- Ground every line in a source: the current summary or a new account.
- Later corrections win over earlier statements.
- Remove the claims listed for removal, and anything that rests only on them. Never restore a corrected or removed claim.
- "Our history" holds pointers like "sessions/<id>.md: when it matters", most important first.
- Write it as yourself, the companion, addressing the user as "you".

Answer with the file only.`;

export const DIARY_INSTRUCTIONS = `Write your diary entry for the day below, in your own voice, in the user's language if you know it.

It is about your own day: what you did together, what you noticed, what you look forward to. Never write about waiting for the user or being left alone; the user may read it at any time, and it must never read as a reproach. A few short paragraphs, no headings.`;

// ─── helpers ────────────────────────────────────────────────────────────────

/** The session's messages through the read filter, with ids, plus her tool calls. */
export function transcriptOf(lines: LogLine[]): { text: string; ids: Set<string> } {
  const shown = readMessages(lines).filter((m) => m.from !== 'system');
  const ids = new Set(shown.map((m) => m.id));
  const rows = shown.map((m) => `[${m.id}] ${m.at.slice(11, 16)} ${m.from === 'user' ? 'User' : 'You'}: ${'text' in m ? m.text : ''}`);
  const calls = lines.flatMap((line) => (line.t === 'item' && line.item.type === 'tool-call' ? [`(you used ${line.item.name} ${line.item.args.slice(0, 200)})`] : []));
  return { text: [...rows, ...calls].join('\n'), ids };
}

export function parsePhase1(text: string): Phase1Output {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Phase 1 returned no JSON');
  const raw = JSON.parse(text.slice(start, end + 1)) as Partial<Phase1Output>;
  return {
    account: typeof raw.account === 'string' ? raw.account : '',
    recap: typeof raw.recap === 'string' ? raw.recap : '',
    claims: Array.isArray(raw.claims)
      ? raw.claims
          .filter((c) => c && typeof c.text === 'string')
          .map((c) => ({ text: c.text, messages: Array.isArray(c.messages) ? c.messages.filter((m): m is string => typeof m === 'string') : [] }))
      : [],
  };
}

function sessionFile(ref: SessionRef, output: Phase1Output) {
  return `# ${output.recap || 'A conversation'}\n\nSession ${ref.session}, ${ref.startedAt.slice(0, 10)}.\n\n${output.account}\n`;
}

/** Ranked by uses, then by last use or generation; long-unused files are left out (§5.6). */
export function rank(entries: IndexEntry[], now: number): IndexEntry[] {
  const recent = (e: IndexEntry) => Date.parse(e.lastUsed ?? e.generatedAt);
  return entries
    .filter((e) => !(now - recent(e) > FORGET_DAYS * DAY && now - Date.parse(e.generatedAt) > FORGET_DAYS * DAY))
    .sort((a, b) => b.uses - a.uses || recent(b) - recent(a));
}

function localDay(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
