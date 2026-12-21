/**
 * The memory pipeline (design_agent §5.6), Codex's two phases run in the
 * foreground app:
 *
 * - phase 1, in a quiet moment of the conversation (`note`) and for whatever
 *   an ended session still holds: a faithful account, a one-line recap and
 *   claims that list the message ids they rest on;
 * - phase 2, consolidation: a new `summary.md` from the old one and the new
 *   accounts;
 * - the diary: on the first open of a day that follows a day with sessions,
 *   and, a few a run, any earlier day still without one.
 *
 * Deleting chat messages leaves what she already remembers: a session
 * is read once, through the read filter, so only a message deleted before
 * that is never learned.
 *
 * It never blocks a turn. Failures are retried at the next trigger and
 * never surface in chat (§7); the memory page shows the last one.
 */
import type { Clock } from '../foundation/clock';
import { lineAt, readMessages, sessionEnded, type LogLine, type SessionLog, type SessionRef } from '../log/sessionLog';
import type { ModelProfile } from '../model/client';
import { redact } from '../model/redact';
import type { Item, ModelAdapter, ModelRequest } from '../model/types';
import { personaLayer, shippedTexts, type Character, type PromptTexts } from '../prompts';
import { SUMMARY_LIMIT, type IndexEntry, type MemoryStore } from './store';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const FORGET_DAYS = 90;
/** Diary entries one run may write; each is a request on the user's key. */
const DIARY_PER_RUN = 3;
const BRIEF = 120;

export interface PipelineOptions {
  log: SessionLog;
  store: MemoryStore;
  client: ModelAdapter;
  profile: () => ModelProfile;
  character: Character;
  /** Her prompt texts, for the diary; the shipped ones when absent. */
  prompts?: () => Promise<PromptTexts>;
  clock: Clock;
  /** The session the conversation is in now; only `note` reads it. */
  currentSession: () => string | null;
  /** Asks her over the conversation as it stands, on its cache; null when she is busy (AgentMind.aside). */
  aside?: (question: string) => Promise<string | null>;
  /**
   * Called after `summary.md` changes. `current`: it only gained what the
   * running conversation holds already, so layer 4 can wait for the next
   * session and the provider's cache stays good.
   */
  onSummary?: (summary: string, current: boolean) => void;
}

export interface Phase1Output {
  account: string;
  recap: string;
  claims: { text: string; messages: string[] }[];
}

export class MemoryPipeline {
  private running: Promise<void> | null = null;
  private lastRun = -Infinity;
  /** Settles once everything said is in the summary, before the diary. */
  private recalled: Promise<void> = Promise.resolve();

  constructor(private readonly o: PipelineOptions) {}

  /** `app-opened`, or a turn that opened a new session (§5.6). At most once per hour. */
  trigger(force = false): Promise<void> {
    if (this.running) return this.running;
    if (!force && this.o.clock.now() - this.lastRun < HOUR) return Promise.resolve();
    this.lastRun = this.o.clock.now();
    return this.begin(() => this.recall(), () => this.diary());
  }

  /** The conversation has gone quiet: what was said since the last time is read while it is fresh. */
  note(): Promise<void> {
    return this.running ?? this.begin(async () => {
      const session = await this.readCurrent();
      if (session) await this.consolidate(session);
    });
  }

  /** Resolves when she remembers all that was said before; also when that failed. */
  async caughtUp(): Promise<void> {
    // A quiet moment's run under way does not cover the ended sessions.
    if (this.running) await this.running;
    void this.trigger(true);
    await this.recalled;
  }

  private begin(recall: () => Promise<void>, after?: () => Promise<void>): Promise<void> {
    const { store } = this.o;
    const now = () => new Date(this.o.clock.now()).toISOString();
    const work = recall();
    this.recalled = work.catch(() => undefined);
    this.running = work
      .then(after)
      .then(() => store.setStatus({ doneAt: now() }))
      .catch(async (error) => {
        console.warn('[memory] pipeline failed; it runs again at the next trigger', error);
        const { doneAt } = await store.status();
        await store.setStatus({ doneAt, failedAt: now(), error: redact(error instanceof Error ? error.message : String(error)).slice(0, 300) });
      })
      .catch((error) => console.warn('[memory] status not saved', error))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  /** Conversations with something said that has not reached the summary yet. */
  async waiting(): Promise<number> {
    const index = await this.o.store.index();
    let n = Object.values(index).filter((e) => e.unsummarized).length;
    for (const ref of await this.endedSessions()) {
      const entry = index[ref.session];
      if (entry && (!entry.through || entry.unsummarized)) continue;
      if (transcriptOf(await this.o.log.read(ref), entry?.through).ids.size) n++;
    }
    return n;
  }

  private async recall(): Promise<void> {
    await this.phase1();
    await this.consolidate();
  }

  /** `current`: the only session with something new, when it is the running one. */
  private async consolidate(current?: string): Promise<void> {
    // Also those a failed run left behind.
    const fresh = Object.values(await this.o.store.index()).filter((e) => e.unsummarized).map((e) => e.session);
    if (fresh.length) await this.phase2(fresh, fresh.every((s) => s === current));
  }

  // ─── phase 1 ────────────────────────────────────────────────────────────

  private async phase1(): Promise<void> {
    const index = await this.o.store.index();
    for (const ref of await this.endedSessions()) {
      const entry = index[ref.session];
      if (entry && !entry.through) continue;
      const transcript = transcriptOf(await this.o.log.read(ref), entry?.through);
      if (transcript.ids.size) await this.keep(ref, await this.extract(transcript), transcript.ids, !!entry);
      if (entry) await this.o.store.closeSession(ref.session);
    }
  }

  /** The running conversation, since it was last read. Returns its session when there was something. */
  private async readCurrent(): Promise<string | null> {
    const session = this.o.currentSession();
    const ref = session && (await this.o.log.sessions()).find((s) => s.session === session);
    if (!ref) return null;
    const entry = (await this.o.store.index())[ref.session];
    const transcript = transcriptOf(await this.o.log.read(ref), entry?.through);
    if (!transcript.heard) return null;
    // She has the conversation before her, so the question only lists the messages it is about.
    const answer = await this.o.aside?.(`${ASIDE_INTRO}\n\n${PHASE1_INSTRUCTIONS}\n\nThe messages this is about:\n${transcript.brief}`).catch(() => null);
    let output: Phase1Output | undefined;
    try {
      if (answer) output = parsePhase1(answer);
    } catch {
      // Read from the log instead.
    }
    await this.keep(ref, output ?? (await this.extract(transcript)), transcript.ids, !!entry, transcript.last);
    return ref.session;
  }

  private async keep(ref: SessionRef, output: Phase1Output, ids: Set<string>, more: boolean, through?: string): Promise<void> {
    const { store } = this.o;
    const claims = grounded(output.claims, ids);
    if (more) await store.addSessionClaims(ref.session, claims);
    else await store.setSessionClaims(ref.session, claims);
    // The index entry comes last: with it, this much of the session counts as read.
    await store.writeSession(ref.session, sessionFile(ref, output, more ? await store.readSession(ref.session) : null), through);
  }

  private async extract({ text: transcript }: Transcript): Promise<Phase1Output> {
    const text = await this.ask(this.o.profile().aux, PHASE1_INSTRUCTIONS, transcript);
    return parsePhase1(text);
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

  private async phase2(changed: string[], current: boolean): Promise<void> {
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
      `## Session files by importance\n${ranked || '(none)'}`,
    ].join('\n\n');
    const summary = (await this.ask(this.o.profile().main, PHASE2_INSTRUCTIONS, input)).trim();
    if (!summary) throw new Error('Consolidation returned nothing');
    await store.writeSummary(summary.slice(0, SUMMARY_LIMIT));
    await store.summarized(changed);
    this.o.onSummary?.(await store.summary(), current);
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
    let written = 0;
    for (const day of [...byDay.keys()].sort().reverse()) {
      if (written === DIARY_PER_RUN) return;
      if (await this.o.store.hasDiary(day)) continue;
      const recaps: string[] = [];
      for (const r of byDay.get(day)!) {
        // No account: everything said was deleted before it was read.
        const file = index[r.session] && (await this.o.store.readSession(r.session));
        if (file) recaps.push(file.split('\n')[0].replace(/^#+\s*/, ''));
      }
      if (!recaps.length) continue;
      const notebook = await this.o.store.notebook();
      const input = `Day: ${day}\n\nWhat happened, session by session:\n${recaps.map((r) => `- ${r}`).join('\n')}\n\nYour notebook:\n${notebook || '(empty)'}`;
      const text = await this.ask(this.o.profile().main, DIARY_INSTRUCTIONS, input, true);
      if (text.trim()) await this.o.store.writeDiary(day, text.trim());
      written++;
    }
  }

  // ─── one request ────────────────────────────────────────────────────────

  private async ask(model: string, instructions: string, input: string, inCharacter = false): Promise<string> {
    const meta: Item['meta'] = { turn: 'memory', at: new Date(this.o.clock.now()).toISOString(), source: 'system' };
    const texts = inCharacter ? ((await this.o.prompts?.()) ?? shippedTexts(this.o.character)) : null;
    const req: ModelRequest = {
      model,
      layers: {
        constitution: texts ? texts.constitution : instructions,
        persona: texts ? personaLayer(texts) : '',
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

/** Asked inside the conversation, which is why it says who is asking. */
const ASIDE_INTRO = `[The conversation is quiet. This is not from the user, and they will not see your answer. Set down what of the messages listed below is worth remembering; the rest you have kept already.]`;

export const PHASE2_INSTRUCTIONS = `You maintain summary.md: what a companion knows about the user. You get the current summary.md, new accounts of conversations, and the session files ranked by importance.

Write the new summary.md, at most 8 KB, in Markdown with exactly these sections:
## About you
## What you've asked of me
## Open threads
## Our history

Rules:
- Ground every line in a source: the current summary or a new account.
- Later corrections win over earlier statements.
- Never restore a corrected claim.
- "Our history" holds pointers like "sessions/<id>.md: when it matters", most important first.
- Write it as yourself, the companion, addressing the user as "you".

Answer with the file only.`;

export const DIARY_INSTRUCTIONS = `Write your diary entry for the day below, in your own voice, in the user's language if you know it.

It is about your own day: what you did together, what you noticed, what you look forward to. Never write about waiting for the user or being left alone; the user may read it at any time, and it must never read as a reproach. A few short paragraphs, no headings.`;

// ─── helpers ────────────────────────────────────────────────────────────────

interface Transcript {
  text: string;
  /** One line per message, cut short. */
  brief: string;
  ids: Set<string>;
  /** The user said something in it. */
  heard: boolean;
  /** When the last message was said. */
  last?: string;
}

/** Claims may only rest on messages that exist. */
const grounded = (claims: Phase1Output['claims'], ids: Set<string>) =>
  claims.map((c) => ({ text: c.text, messages: c.messages.filter((id) => ids.has(id)) })).filter((c) => c.text && c.messages.length);

/** The session's messages after `through`, through the read filter, with ids, plus her tool calls. */
export function transcriptOf(lines: LogLine[], through = ''): Transcript {
  const shown = readMessages(lines).filter((m) => m.from !== 'system' && m.at > through);
  const ids = new Set(shown.map((m) => m.id));
  const rows = shown.map((m) => `[${m.id}] ${m.at.slice(11, 16)} ${m.from === 'user' ? 'User' : 'You'}: ${'text' in m ? m.text : ''}`);
  const calls = lines.flatMap((line) => (line.t === 'item' && line.item.type === 'tool-call' && line.item.meta.at > through ? [`(you used ${line.item.name} ${line.item.args.slice(0, 200)})`] : []));
  return {
    text: [...rows, ...calls].join('\n'),
    brief: rows.map((row) => (row.length > BRIEF ? `${row.slice(0, BRIEF)}…` : row)).join('\n'),
    ids,
    heard: shown.some((m) => m.from === 'user'),
    last: shown.at(-1)?.at,
  };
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

function sessionFile(ref: SessionRef, output: Phase1Output, before: string | null) {
  // The recap is of the whole conversation; the accounts follow each other.
  if (before) return `# ${output.recap || before.split('\n')[0].replace(/^#\s*/, '')}\n${before.split('\n').slice(1).join('\n')}\n${output.account}\n`;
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
