/**
 * The agent's `Mind` (design_agent §4.1, §5): Codex's turn loop for her.
 * A turn samples, runs the tools the response asked for, and samples again
 * until a response holds no calls or a cap is hit. Messages that arrive
 * mid-turn join it (§5.2); a request still streaming is cancelled and
 * sampled again, unless she is at work: then she finishes that step first.
 */
import { isAbortError, type Clock } from '../foundation/clock';
import type { Random } from '../foundation/random';
import {
  CARRIED, hasCompaction, isSaid, lastMessageAt, lineAt, memoryActId, messageTurn, perceptionId, repeats, selfStarted, readHistory, readMessages, sessionEnded, unfinishedConsents, unfinishedTurn, untakenMessages, unreadMessages, untoldFailure,
  type ConsentLine, type LoggedMessage, type LogLine, type Failure, type SessionLog, type SessionRef, type TurnPerception, type UndoLine,
} from '../log/sessionLog';
import { hashObject } from '../../history/objects';
import { capabilityFor } from '../model/capabilities';
import { compact, compactionThreshold, dropOldestTurns, estimateTokens, requestTokens } from './compaction';
import type { ConsentTarget, Deeds, UndoAction } from '../tools/deeds';
import type { Deed, ItemState, Mind, MindEvent, MindStatus, NoticeCode, Perception, TurnEndReason, Withdrawn } from '../mind';
import { memoryAct } from '../memory/acts';
import type { ModelProfile } from '../model/client';
import { ModelError } from '../model/errors';
import { parseArgs } from '../model/schema';
import type { Effort, Item, Meta, ModelAdapter, ModelRequest, Picture, ToolSpec } from '../model/types';
import { INNER_VOICE_RULE } from '../model/innerVoice';
import { MANUAL_INDEX, personaLayer, promptVersions, shippedTexts, type Character, type PromptTexts } from '../prompts';
import { CrisisFloor } from '../crisis/floor';
import { helplinesFor } from '../crisis/helplines';
import type { Moderate } from '../crisis/moderation';
import type { PictureStore } from '../pictures/pictures';
import type { SentSticker, Sticker } from '../stickers/book';
import { momentBlock, userItemText } from './moment';

export interface ToolContext {
  turn: string;
  /** Stable for this call, across a re-run after a resume (§5.3). */
  key: string;
  /** The user wrote to her in this turn (§4.5). */
  byMessage: boolean;
  /** The user allowed this stored call (§4.6). */
  consented?: ConsentTarget;
}

export interface ToolResult {
  ok: boolean;
  output: string;
  /** Something the user can take back. */
  undo?: { deed: Deed; action: UndoAction };
  /** The call must wait for the user; `output` is replaced. */
  consent?: { question: string; about: Deed; target: ConsentTarget };
  /** The work level the rest of the turn needs (§4.12). */
  effort?: Effort;
  picture?: Picture;
  /** What she says she is busy with; empty clears it. */
  doing?: string;
  /** She leaves the message unanswered. */
  silent?: true;
  /** What she wrote down about a picture of theirs. */
  pictured?: { id: string; text: string };
  /** A sticker for the chat. */
  sticker?: Sticker;
}

export interface Tool {
  spec: ToolSpec;
  /** Offered only to a model that takes images. */
  images?: true;
  run(args: unknown, signal: AbortSignal, ctx: ToolContext): Promise<ToolResult>;
}

export interface AgentMindOptions {
  /**
   * Keys calls by the call alone, not the session: the demo replays recorded
   * calls in a new session, and her later calls name what earlier ones made
   * (design_agent §4.10).
   */
  stableCallKeys?: boolean;
  /** Spike: she thinks a line before she speaks (model/innerVoice.ts). */
  innerVoice?: boolean;
  client: ModelAdapter;
  /** The same model for `aside`, whose connection says nothing of the user's messages; `client` when absent. */
  asideClient?: ModelAdapter;
  /** A function when model ids are settings (design_agent §4.12). */
  profile: ModelProfile | (() => ModelProfile);
  character: Character;
  /** The prompt texts, read once per turn; the shipped ones when absent. */
  prompts?: () => Promise<PromptTexts>;
  log: SessionLog;
  clock: Clock;
  random: Random;
  hasKey: () => Promise<boolean>;
  tools?: Tool[];
  /** What became of her deeds, and how they are taken back. */
  deeds?: Deeds;
  /** Passive perceptions, for her trigger wakes (§4.11). */
  onPassive?: (p: Perception) => void;
  wakes?: () => Promise<{ skipped: string[]; left: number }>;
  /** The pictures the user sent (§4.14). */
  pictures?: Pick<PictureStore, 'read' | 'remove'>;
  recordTitle?: (id: string) => string | undefined;
  /** Where the user is when it is not a room, in words. */
  place?: () => string | undefined;
  /** Where the user is, when no message says so. */
  here?: () => { room: string; page: string } | undefined;
  /** Where her body is, in words, for the moment block. */
  body?: (room?: string) => string | undefined;
  /** The device's region, for helplines (§5.8). */
  region?: () => string | null;
  moderate?: Moderate;
  locale?: () => string;
  timeZone?: string;
  /** How long the user must have been quiet before she reads what they wrote; none when absent (§5.2). */
  settleMs?: number;
  /** Layer 4, `summary.md` (§4.8). */
  known?: () => string;
  maxOutputTokens?: number;
  /** The compaction cap in tokens (§5.4; default 60k). */
  compactionCap?: number;
  /** A new session opened; `previous` has ended (memory pipeline trigger, §5.6). */
  onSessionOpened?: (previous: SessionRef | null) => void;
  /** Messages were deleted from `session` (§4.7). */
  onDeleted?: (ids: string[], session: SessionRef) => void;
  /** The app was opened (memory pipeline trigger, §5.6). */
  onAppOpened?: () => void;
}

/** A consent or undo item the conversation may act on. */
type LiveItem = { ref: SessionRef; line: ConsentLine | UndoLine; settled?: ItemState; shown?: string };

/** Caps (§5.2). */
export const MAX_SAMPLES = 40;
export const MAX_TOOL_CALLS = 80;
const CARRY_OVER = 6;
/** Pictures of theirs in front of her: past the first number, only the newest of the second stay, so the cache breaks rarely. */
const PICTURES_MAX = 8;
const PICTURES_KEPT = 4;
/** Room work writes art and thinks longer; both count as output. */
const BUILD_OUTPUT_TOKENS = 16_000;
const OUTPUT_LIMIT = 4096;
const CONSENT_MS = 24 * 60 * 60 * 1000;
/** She waits no longer than this for someone who keeps typing. */
const SETTLE_MAX_MS = 15_000;
/** Tools whose use is work the user waits for; looking something up is not. */
const WORK = /^(room|manual|dock|data)\./;
const WHY_FAILED: Partial<Record<NoticeCode, string>> = {
  unreachable: 'Your connection dropped while you were answering.',
  'provider-busy': 'The model you think with was too busy to let you answer; their connection was fine.',
  'rate-limited': 'The provider of the model you think with is limiting how much you may use it.',
};
const EFFORTS: Effort[] = ['low', 'medium', 'high'];

export class AgentMind implements Mind {
  private readonly listeners = new Set<(e: MindEvent) => void>();
  private ref: SessionRef | null = null;
  private history: Item[] = [];
  private lastActivity = 0;
  private lastHerAt: number | undefined;
  private queue: TurnPerception[] = [];
  private consents: LiveItem[] = [];
  /** Wakes and greetings, each with a turn of its own. */
  private selfStarts: TurnPerception[] = [];
  private lastUser: number | undefined;
  private readonly items = new Map<string, LiveItem>();
  private byMessage = false;
  private effort: Effort = 'low';
  /** The running turn's prompt texts: an edit counts from the next turn. */
  private texts: PromptTexts;
  private passive: string[] = [];
  private running = false;
  private resumeTurn = false;
  private resumeByMessage = false;
  private retryFor: string | null = null;
  /** The running turn has used a work tool. */
  private working = false;
  /** The running request has begun to write what she says. */
  private speaking = false;
  /** The running request has reached the model. */
  private reached = false;
  /** She chose not to answer. */
  private silent = false;
  /** She answered with a sticker since the last message. */
  private stickered = false;
  /** Messages taken into the history that no request has carried yet. */
  private unread: string[] = [];
  /** Messages being written down, not in the queue yet. */
  private arriving = 0;
  /** What she said while a message waited; the user never saw it. */
  private withheld: Withdrawn[] = [];
  /** Why her last answer failed, until she is told. */
  private failure: Failure | null = null;
  private lastArrived = -Infinity;
  private lastKey = -Infinity;
  private request: AbortController | null = null;
  private cancelledForMessage = false;
  private interrupted = false;
  private currentStatus: MindStatus = 'ready';
  private started: Promise<void> | null = null;
  private earlierCursor: number | undefined;
  /** A deletion touched a compacted session: compact again from the filtered log. */
  private recompact = false;
  private compactedForError = false;
  /** Serializes log writes made outside the turn loop. */
  private writes: Promise<void> = Promise.resolve();

  private readonly crisis: CrisisFloor;

  constructor(private readonly o: AgentMindOptions) {
    this.texts = shippedTexts(o.character);
    this.crisis = new CrisisFloor({
      log: o.log,
      clock: o.clock,
      region: () => o.region?.() ?? null,
      moderate: o.moderate,
      flush: () => this.writes,
      card: async (message, region, ref) => {
        await o.log.append(ref, { t: 'notice', at: this.nowIso(), code: 'helpline', replyTo: message, region });
        this.emit({ kind: 'notice', level: 'warning', code: 'helpline', replyTo: message, helplines: { region: region ?? '', lines: helplinesFor(region) } });
      },
    });
    o.deeds?.onChange(() => this.refreshItems());
  }

  // ─── Mind ──────────────────────────────────────────────────────────────

  status(): MindStatus {
    return this.currentStatus;
  }

  subscribe(listener: (e: MindEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  perceive(p: Perception): void {
    const message = p.kind === 'message';
    if (message) this.arriving++;
    void this.start().then(() => this.take(p)).finally(() => {
      if (message) this.arriving--;
    });
  }

  interrupt(): void {
    if (!this.running) return;
    this.interrupted = true;
    this.request?.abort();
  }

  // ─── beyond Mind: used by the shell binding ──────────────────────────

  /** Loads the open session, resumes an unfinished turn and queued messages (§5.1, §5.3). */
  start(): Promise<void> {
    this.started ??= this.load();
    return this.started;
  }

  /** The current session's messages through the read filter, for the conversation after a restart. */
  async messages() {
    await this.start();
    return this.ref ? this.withItems(readMessages(await this.o.log.read(this.ref)), this.ref) : [];
  }

  /** The messages of the session before the earliest one returned so far (`Conversation.loadEarlier`). */
  async earlier(): Promise<ReturnType<typeof readMessages>> {
    await this.start();
    const sessions = await this.o.log.sessions();
    const current = this.ref ? sessions.findIndex((s) => s.session === this.ref!.session) : sessions.length;
    this.earlierCursor ??= current < 0 ? sessions.length : current;
    while (this.earlierCursor > 0) {
      this.earlierCursor--;
      const ref = sessions[this.earlierCursor];
      const shown = this.withItems(readMessages(await this.o.log.read(ref)), ref);
      if (shown.length) return shown;
    }
    return [];
  }

  /** The session the conversation is in, if one is open and has not ended (§4.7). */
  currentSession(): string | null {
    if (!this.ref || sessionEnded(this.lastActivity, this.o.clock.now())) return null;
    return this.ref.session;
  }

  /** When the user last wrote, in any session. */
  async lastUserAt(): Promise<number | undefined> {
    await this.start();
    if (this.lastUser !== undefined) return this.lastUser;
    for (const ref of [...(await this.o.log.sessions())].reverse()) {
      const at = lastMessageAt(await this.o.log.read(ref));
      if (at !== undefined) return (this.lastUser ??= at);
    }
    return undefined;
  }

  /** Re-checks the key, e.g. after it was saved in settings. */
  async refreshKey(): Promise<void> {
    const has = await this.o.hasKey();
    if (!has) this.setStatus('needs-key');
    else if (this.currentStatus === 'needs-key' || this.currentStatus === 'offline') this.setStatus(this.running ? 'thinking' : 'ready');
  }

  /** Answers a kept message again after a failure notice (§7). */
  retry(message: string): void {
    void this.start().then(() => {
      if (this.running) return;
      this.retryFor = message;
      void this.pump();
    });
  }

  /** The provider accepted a request. */
  opened(): void {
    if (!this.request) return;
    this.reached = true;
    const messages = this.unread.splice(0);
    if (messages.length) void this.write({ t: 'read', at: this.nowIso(), ids: messages });
    this.emit({ kind: 'read', messages });
  }

  /** The connection dropped and is tried again. */
  reconnecting(ms: number): void {
    if (this.request) this.emit({ kind: 'reconnecting', ms });
  }

  /** The user is writing: she lets them finish. */
  composing(): void {
    this.lastKey = this.o.clock.now();
  }

  /**
   * One question over the conversation as it stands, outside it: neither the
   * question nor the answer is kept. The request starts like her next one, so
   * the provider's cache covers it (§5.6). Null while she is busy.
   */
  async aside(question: string): Promise<string | null> {
    if (this.running || !this.ref || !this.history.length) return null;
    const req = this.requestFor('none');
    const ask: Item = { type: 'message', role: 'user', text: question, meta: this.meta('memory', 'system') };
    let text = '';
    for await (const event of (this.o.asideClient ?? this.o.client).stream({ ...req, history: [...req.history, ask] }, new AbortController().signal)) {
      if (event.kind === 'message') text += (text ? '\n\n' : '') + event.text;
    }
    return text;
  }

  /** Records message deletions in the log of each session they belong to (§4.7). */
  async deleteMessages(ids: string[]): Promise<void> {
    await this.start();
    const wanted = new Set(ids);
    for (const ref of [...(await this.o.log.sessions())].reverse()) {
      if (!wanted.size) break;
      const lines = await this.o.log.read(ref);
      const here = readMessages(lines).map((m) => m.id).filter((id) => wanted.has(id));
      // The session after a message's own may have taken a copy over (§5.2).
      const copied = [...wanted].filter((id) => !here.includes(id) && repeats(lines, id));
      if (!here.length && !copied.length) continue;
      here.forEach((id) => wanted.delete(id));
      const pictures = lines.flatMap((l) => (l.t === 'perceived' && l.perception.kind === 'message' && here.includes(l.perception.id) ? (l.perception.pictures ?? []).map((p) => p.id) : []));
      const line: LogLine = { t: 'deleted', at: this.nowIso(), ids: [...here, ...copied] };
      if (this.ref && ref.session === this.ref.session) {
        await this.write(line);
        const after = await this.o.log.read(ref);
        this.history = await this.inView(readHistory(after));
        if (hasCompaction(after)) this.recompact = true;
      } else {
        await this.o.log.append(ref, line);
      }
      if (pictures.length) {
        await this.o.pictures?.remove(pictures);
        // One of them may have been looked at again. She can look anew at any that is left.
        this.history = this.history.map((item) => (item.type === 'tool-output' ? withoutBytes(item) : item));
      }
      if (here.length) this.o.onDeleted?.(here, ref);
    }
  }

  // ─── consent and undo (§4.5, §4.6) ─────────────────────────────────────

  /** A consent chip was tapped. The stored call runs before her next turn. */
  async answer(request: string, granted: boolean): Promise<void> {
    await this.start();
    const item = this.items.get(request);
    if (item?.line.t !== 'consent') return;
    const open = this.stateOf(item).state === 'open';
    if (!open) return this.refreshItems();
    item.settled = granted ? 'allowed' : 'declined';
    await this.o.log.append(item.ref, { t: 'consent-answer', at: this.nowIso(), request, granted });
    this.refreshItems();
    this.consents.push(item);
    void this.pump();
  }

  /** The user takes one of her deeds back. */
  async undo(notice: string): Promise<void> {
    await this.start();
    const item = this.items.get(notice);
    if (item?.line.t !== 'undo' || !this.o.deeds) return;
    const now = this.stateOf(item);
    if (now.state !== 'open') return this.refreshItems();
    if (this.o.deeds.undo(notice, item.line.action, !!now.restore)) {
      item.settled = 'undone';
      await this.o.log.append(item.ref, { t: 'undone', at: this.nowIso(), notice });
      const { deed } = item.line;
      // A room change reaches her as `room-changed`.
      if (deed.kind === 'record') this.passive.push(`They undid your ${deed.op} of the ${deed.type} "${deed.title}" (${clockTime(this.nowIso())}).`);
      else if (deed.kind === 'room' && deed.act === 'build') this.passive.push(`They undid the room you built, ${deed.room}: it is removed (${clockTime(this.nowIso())}).`);
      else if (deed.kind === 'room' && deed.act === 'remove') this.passive.push(`They brought back the room ${deed.room} you removed (${clockTime(this.nowIso())}).`);
      else if (deed.kind === 'dock') this.passive.push(`They put the dock back as it was (${clockTime(this.nowIso())}).`);
    }
    this.refreshItems();
  }

  private stateOf({ line, settled }: LiveItem): { state: ItemState; restore?: boolean } {
    if (settled) return { state: settled };
    if (line.t === 'undo') return this.o.deeds?.undoState(line.action) ?? { state: 'expired' };
    const late = this.o.clock.now() - Date.parse(line.at) >= CONSENT_MS;
    return { state: !late && this.o.deeds?.valid(line.target) ? 'open' : 'expired' };
  }

  private register(line: ConsentLine | UndoLine, ref: SessionRef, settled?: ItemState) {
    const id = line.t === 'consent' ? line.request : line.notice;
    const item = this.items.get(id) ?? { ref, line, ...(settled && { settled }) };
    this.items.set(id, item);
    return item;
  }

  private withItems(messages: LoggedMessage[], ref: SessionRef): LoggedMessage[] {
    return messages.map((m) => {
      if (m.from !== 'system' || 'code' in m || 'act' in m) return m;
      const item = this.register('consent' in m ? m.consent : m.undo, ref, m.state === 'open' ? undefined : m.state);
      const state = this.stateOf(item);
      item.shown = JSON.stringify(state);
      return { ...m, ...state };
    });
  }

  /** Tells the conversation about items whose state changed. */
  private refreshItems() {
    for (const [id, item] of this.items) {
      const state = this.stateOf(item);
      const key = JSON.stringify(state);
      if (key === item.shown) continue;
      item.shown = key;
      this.emit({ kind: 'item-state', id, ...state });
    }
  }

  /** Runs an allowed call exactly as stored, then lets her know. Its key makes a second run harmless. */
  private async settleConsent(item: LiveItem) {
    const line = item.line as ConsentLine;
    const granted = item.settled === 'allowed';
    await this.ensureSession();
    let outcome: string | undefined;
    if (granted) {
      const result = await this.execute(line.tool, line.args, { turn: line.request, key: line.key, byMessage: false, consented: line.target });
      outcome = result.output;
      if (result.undo) await this.offerUndo(line.key, result.undo);
    }
    const perception: TurnPerception = { kind: 'consent', request: line.request, granted, at: this.nowIso(), ...(outcome !== undefined && { outcome }) };
    await this.write({ t: 'perceived', at: perception.at, perception });
    this.lastActivity = this.o.clock.now();
    this.queue.push(perception);
  }

  private async offerUndo(key: string, { deed, action }: NonNullable<ToolResult['undo']>) {
    const notice = `undo_${key}`;
    if (!this.ref || this.items.has(notice)) return;
    const line: UndoLine = { t: 'undo', at: this.nowIso(), notice, deed, action };
    await this.write(line);
    this.register(line, this.ref).shown = JSON.stringify({ state: 'open' });
    this.emit({ kind: 'undo-offer', notice, deed });
    this.refreshItems();
  }

  // ─── startup ───────────────────────────────────────────────────────────

  private async load() {
    if (!(await this.o.hasKey())) this.currentStatus = 'needs-key';
    await this.o.deeds?.ready().catch((error) => console.warn('[agent] records are not readable', error));
    const sessions = await this.o.log.sessions();
    const last = sessions.at(-1);
    if (!last) return;
    const lines = await this.o.log.read(last);
    const lastAt = lines.map(lineAt).filter(Boolean).at(-1);
    this.lastHerAt = lastHerTime(lines);
    // Nothing may wait between here and the end: a consent's turn starts as soon as anything does.
    const history = await this.inView(readHistory(lines));
    await this.loadItems(sessions);
    if (this.consents.length) queueMicrotask(() => void this.pump());
    if (!lastAt || sessionEnded(Date.parse(lastAt), this.o.clock.now())) {
      this.crisis.restore(lines, last, new Set(), false);
      return;
    }
    this.ref = last;
    this.history = history;
    this.lastActivity = Date.parse(lastAt);
    const untaken = untakenMessages(lines);
    this.unread = unreadMessages(lines);
    this.failure = untoldFailure(lines);
    const own = (p: TurnPerception) => p.kind === 'wake' || p.kind === 'greeting';
    this.queue = untaken.filter((p) => !own(p));
    this.selfStarts = untaken.filter(own);
    const unfinished = unfinishedTurn(lines);
    this.resumeTurn = unfinished !== null && this.queue.length === 0;
    this.resumeByMessage = messageTurn(lines, unfinished);
    this.crisis.restore(lines, last, this.waiting(), unfinished !== null || this.queue.length > 0);
    if (this.resumeTurn || this.queue.length || this.selfStarts.length) queueMicrotask(() => void this.pump());
  }

  /** Consents of the last day may still be answered or unfinished; undo items of this session are found again. */
  private async loadItems(sessions: SessionRef[]) {
    const since = this.o.clock.now() - 2 * CONSENT_MS;
    const recent = await Promise.all(sessions.filter((s, i) => i === sessions.length - 1 || Date.parse(s.startedAt) >= since)
      .map(async (ref) => ({ ref, lines: await this.o.log.read(ref) })));
    const perceived = new Set(recent.flatMap(({ lines }) => lines.flatMap((l) => (l.t === 'perceived' ? [perceptionId(l.perception)] : []))));
    for (const { ref, lines } of recent) {
      this.withItems(readMessages(lines), ref);
      for (const line of unfinishedConsents(lines, perceived)) this.consents.push(this.items.get(line.request)!);
    }
  }

  private async ensureSession() {
    const now = this.o.clock.now();
    if (this.ref && !sessionEnded(this.lastActivity, now)) return;
    const previous = this.ref ?? (await this.o.log.sessions()).at(-1) ?? null;
    const carried = previous ? await this.carryOver(previous) : [];
    const at = this.nowIso();
    this.ref = await this.o.log.open({
      t: 'meta',
      session: this.o.random.id('session'),
      character: this.o.character.id,
      model: this.profile().main,
      prompts: promptVersions(this.o.character),
      at,
    });
    this.history = [];
    for (const item of carried) await this.appendItem(item);
    this.lastActivity = now;
    this.recompact = false;
    this.o.onSessionOpened?.(previous);
  }

  /** The last 6 messages of the previous session, through the read filter (§5.2). */
  private async carryOver(ref: SessionRef): Promise<Item[]> {
    const shown = readMessages(await this.o.log.read(ref)).filter(isSaid).filter((m) => !(m.from === 'her' && m.sticker));
    const recent = shown.slice(-CARRY_OVER);
    const items: Item[] = [];
    for (const m of recent) {
      const meta: Meta = { turn: CARRIED, at: m.at, source: m.from === 'user' ? 'user' : 'her', message: m.id, ...(m.from === 'her' && { bubbles: [m.id] }) };
      const last = items.at(-1);
      // Bubbles of one say travel together as one assistant message.
      if (m.from === 'her' && last?.type === 'message' && last.role === 'assistant' && last.meta.message?.split('#')[0] === m.message) {
        items[items.length - 1] = { ...last, text: `${last.text}\n\n${m.text}`, meta: { ...last.meta, bubbles: [...last.meta.bubbles!, m.id] } };
      } else {
        items.push({ type: 'message', role: m.from === 'user' ? 'user' : 'assistant', text: m.from === 'user' ? this.wordsOf(m) : m.text, ...(m.from === 'user' && m.pictures && { pictures: m.pictures }), meta });
      }
    }
    return items;
  }

  // ─── perceptions ───────────────────────────────────────────────────────

  private async take(p: Perception) {
    if (p.kind === 'message') {
      await this.ensureSession();
      await this.write({ t: 'perceived', at: p.at, perception: p });
      if (p.withdrawn?.length) await this.write({ t: 'withdrawn', at: p.at, withdrawn: p.withdrawn });
      this.lastActivity = Date.parse(p.at) || this.o.clock.now();
      this.lastUser = this.lastActivity;
      this.lastArrived = this.o.clock.now();
      this.crisis.message(p.id, p.text, this.ref!);
      this.queue.push(p);
      if (this.running && this.request && (!this.working || this.speaking)) {
        // A request still streaming is cancelled and sampled again with the message (§5.2).
        // At work she finishes the step first: a long one would never end otherwise.
        this.cancelledForMessage = true;
        this.request.abort();
      }
      void this.pump();
      return;
    }
    if (p.kind === 'wake' || p.kind === 'greeting') {
      await this.ensureSession();
      await this.write({ t: 'perceived', at: p.at, perception: p });
      this.lastActivity = this.o.clock.now();
      this.selfStarts.push(p);
      void this.pump();
      return;
    }
    if (p.kind === 'app-opened') {
      this.o.onAppOpened?.();
      this.refreshItems();
      this.passive.push(`They opened the app (${clockTime(p.at)}).`);
    } else if (p.kind === 'called-over') {
      this.passive.push(`They called you over to another window of the app; you came along, and everything goes on from there (${clockTime(p.at)}).`);
    } else if (p.kind === 'body') {
      const e = p.event;
      this.passive.push(e.kind === 'dragged' ? `They moved you in room "${e.room}" (${clockTime(p.at)}).` : `They ${e.kind} you in room "${e.room}" (${clockTime(p.at)}).`);
    } else if (p.kind === 'room-changed') {
      const { changes, kind } = p.entry;
      const ids = [...changes.added.map((i) => '+' + i), ...changes.removed.map((i) => '-' + i), ...changes.changed.map((i) => '~' + i)];
      if (p.entry.script) ids.push('code');
      this.passive.push(`They changed something of yours in room "${p.room}" (${kind}: ${ids.slice(0, 8).join(' ')}) (${clockTime(p.at)}).`);
    } else if (p.kind === 'room-opened') {
      this.passive.push(`They opened room "${p.room}" (${clockTime(p.at)}).`);
    } else if (p.kind === 'room-fault') {
      this.passive.push(`Your code in room "${p.room}" (version ${p.version}) failed: ${p.detail} (${clockTime(p.at)}).`);
    } else if (p.kind === 'record-changed') {
      const title = this.o.recordTitle?.(p.id);
      this.passive.push(`${p.by === 'user' ? 'They' : 'A room'} changed the ${p.type} ${title ? `"${title}" ` : ''}${p.id} (${clockTime(p.at)}).`);
    }
    this.o.onPassive?.(p);
  }

  // ─── the turn loop ─────────────────────────────────────────────────────

  private async pump() {
    if (this.running) return;
    while (this.queue.length || this.resumeTurn || this.retryFor || this.consents.length || this.selfStarts.length) {
      this.running = true;
      // A stored call runs between turns, so it never races a tool (§6.1).
      const consent = this.resumeTurn ? undefined : this.consents.shift();
      if (consent) await this.settleConsent(consent).catch((error) => console.warn('[agent] consent failed', error));
      const own = this.queue.length || this.resumeTurn || this.retryFor ? undefined : this.selfStarts.shift();
      if (own) this.queue.push(own);
      await this.settle();
      const cause = own ? own.kind : this.queue.length ? (this.queue.some((p) => p.kind === 'message') ? 'message' : 'consent') : this.resumeTurn ? 'resume' : 'retry';
      if (!this.queue.length && !this.resumeTurn && !this.retryFor) continue;
      this.byMessage = this.resumeTurn ? this.resumeByMessage : cause === 'retry' && this.lastUserSource() === 'user';
      this.resumeTurn = false;
      this.retryFor = null;
      await this.runTurn(cause);
    }
    this.running = false;
  }

  /** Several messages in a row are read together: she waits until the user has stopped. */
  private async settle() {
    const wait = this.o.settleMs ?? 0;
    const { clock } = this.o;
    const from = clock.now();
    while (wait && this.queue.some((p) => p.kind === 'message') && clock.now() - from < SETTLE_MAX_MS) {
      const left = Math.max(this.lastArrived, this.lastKey) + wait - clock.now();
      if (left <= 0) return;
      await clock.sleep(left);
    }
  }

  private async runTurn(cause: string) {
    this.running = true;
    // What the user asks gets thought through; her own and quiet turns start light.
    this.effort = cause === 'message' ? 'medium' : 'low';
    this.interrupted = false;
    this.working = false;
    this.silent = this.stickered = false;
    const turn = this.o.random.id('turn');
    await this.ensureSession();
    this.texts = (await this.o.prompts?.()) ?? this.texts;
    await this.write({ t: 'turn-start', turn, at: this.nowIso(), cause, ...(this.texts.edited && { edited: this.texts.edited }) });
    this.emit({ kind: 'turn-start', turn });
    this.compactedForError = false;
    const reason = await this.loop(turn, cause).catch((error) => {
      console.warn('[agent] turn failed', error);
      return 'failed' as const;
    });
    if (reason === 'done') await this.maybeCompact(turn).catch((error) => console.warn('[agent] compaction failed', error));
    await this.write({ t: 'turn-end', turn, at: this.nowIso(), reason });
    await this.crisis.turnEnded(this.waiting());
    this.request = null;
    if (this.currentStatus === 'thinking') this.setStatus('ready');
    this.emit({ kind: 'turn-end', turn, reason });
  }

  private async loop(turn: string, cause: string): Promise<TurnEndReason> {
    if (!(await this.o.hasKey())) {
      this.setStatus('needs-key');
      await this.takeQueued(turn);
      if (!this.quiet()) await this.notice('no-key', this.lastUserMessage());
      return 'failed';
    }
    this.setStatus('thinking');
    if (cause === 'retry' && !this.queue.length) await this.takeRetry(turn);
    await this.takeQueued(turn);
    await this.runDanglingCalls(turn);

    let samples = 0;
    let toolCalls = 0;
    let emptyRetried = false;
    for (;;) {
      const capped = samples >= MAX_SAMPLES || toolCalls >= MAX_TOOL_CALLS;
      samples++;
      await this.maybeCompact(turn);
      const result = await this.sample(turn, capped ? 'none' : 'auto');
      if (result.kind === 'too-long') {
        await this.compactNow(turn, true);
        samples--;
        continue;
      }
      if (result.kind === 'cancelled') {
        // What was written since gets a turn of its own.
        if (samples > MAX_SAMPLES) return 'step-cap';
        await this.takeQueued(turn);
        continue;
      }
      if (result.kind === 'interrupted') return 'interrupted';
      if (result.kind === 'failed') return 'failed';
      if (capped) return 'step-cap';
      if (result.calls.length) {
        for (const call of result.calls) {
          if (this.interrupted) {
            await this.appendItem({ type: 'tool-output', call: call.call, ok: false, output: 'aborted', meta: this.meta(turn, 'tool') });
            continue;
          }
          toolCalls++;
          await this.runCall(turn, call);
        }
        if (this.interrupted) return 'interrupted';
        if (this.silent && !this.queue.length) return 'done';
        await this.takeQueued(turn);
        continue;
      }
      if (!result.said && this.stickered && !this.queue.length) return 'done';
      if (!result.said && !emptyRetried && this.lastUserMessage() && !this.quiet()) {
        emptyRetried = true;
        continue;
      }
      // Nothing more to add after words she said earlier in the turn is no failure.
      if (!result.said && !this.quiet() && this.lastUserMessage()) await this.notice('reply-failed', this.lastUserMessage());
      if (this.queue.length) await this.takeQueued(turn);
      else return 'done';
    }
  }

  /** One sampling request. Items are appended only when the response completes. */
  private async sample(turn: string, toolChoice: 'auto' | 'none') {
    const at = this.nowIso();
    const req = this.requestFor(toolChoice);
    const result = await this.request1(turn, req);
    const tokens = (x: unknown) => estimateTokens(typeof x === 'string' ? x : JSON.stringify(x));
    await this.write({
      t: 'sample', turn, at, ms: this.o.clock.now() - Date.parse(at), model: req.model, effort: req.effort,
      layers: { ...Object.fromEntries(Object.entries(req.layers).map(([k, v]) => [k, tokens(v)])), tools: tokens(req.tools), history: requestTokens({ layers: { constitution: '', persona: '', manual: '', known: '' }, history: req.history, tools: [] }) },
      outcome: result.kind,
    });
    return result;
  }

  private async request1(turn: string, req: ModelRequest) {
    const controller = new AbortController();
    this.request = controller;
    this.speaking = this.reached = false;
    this.cancelledForMessage = false;
    const items: Item[] = [];
    const calls: Extract<Item, { type: 'tool-call' }>[] = [];
    const says: { id: string; text: string }[] = [];
    let messageId: string | null = null;
    let usage: Extract<LogLine, { t: 'usage' }> | null = null;
    try {
      for await (const event of this.o.client.stream(req, controller.signal)) {
        // Without a connection to watch (a test, the demo), the first event says as much.
        if (!this.reached) this.opened();
        switch (event.kind) {
          case 'text-delta':
            this.speaking = true;
            messageId ??= this.o.random.id('msg');
            this.emit({ kind: 'say-delta', message: messageId, text: event.text });
            break;
          case 'message': {
            const id = messageId ?? this.o.random.id('msg');
            messageId = null;
            says.push({ id, text: event.text });
            items.push({ type: 'message', role: 'assistant', text: event.text, meta: { ...this.meta(turn, 'her'), message: id } });
            break;
          }
          case 'reasoning':
            items.push({ type: 'reasoning', adapter: this.o.client.kind, model: req.model, opaque: event.opaque, summary: event.summary, meta: this.meta(turn, 'her') });
            if (event.summary) this.emit({ kind: 'model-reasoning', text: event.summary });
            break;
          case 'tool-call': {
            const item = { type: 'tool-call' as const, call: event.call, name: event.name, args: event.args, meta: this.meta(turn, 'her') };
            items.push(item);
            calls.push(item);
            break;
          }
          case 'usage':
            usage ={ t: 'usage', turn, at: this.nowIso(), model: req.model, input: event.input, cachedInput: event.cachedInput, output: event.output, reasoning: event.reasoning };
            break;
          case 'done':
            break;
        }
      }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        if (this.cancelledForMessage) return { kind: 'cancelled' as const };
        return { kind: 'interrupted' as const };
      }
      if (error instanceof ModelError && error.kind === 'context-too-long' && !this.compactedForError) {
        // Compact, then retry once (§4.3.4).
        this.compactedForError = true;
        return { kind: 'too-long' as const };
      }
      await this.failed(error);
      return { kind: 'failed' as const };
    } finally {
      if (this.request === controller) this.request = null;
    }
    if (this.cancelledForMessage) return { kind: 'cancelled' as const };
    const overtaken = this.arriving > 0 || this.queue.some((p) => p.kind === 'message');
    if (!calls.length && req.toolChoice === 'auto' && overtaken) {
      // Only words, and the user wrote meanwhile: she answers everything at once instead.
      if (usage) await this.write(usage);
      return { kind: 'cancelled' as const };
    }
    for (const item of items) await this.appendItem(item);
    if (usage) await this.write(usage);
    if (this.currentStatus === 'offline') this.setStatus('thinking');
    if (calls.length && overtaken && says.length) {
      // Her work goes on; the words that came with it stay unsent, and one answer covers everything.
      const withdrawn = says.map((say) => ({ message: say.id, from: 0, text: say.text }));
      await this.write({ t: 'withdrawn', at: this.nowIso(), withdrawn });
      this.withheld.push(...withdrawn);
      return { kind: 'ok' as const, calls, said: false };
    }
    for (const say of says) {
      this.lastHerAt = this.o.clock.now();
      this.emit({ kind: 'say', message: say.id, text: say.text, turn });
    }
    return { kind: 'ok' as const, calls, said: says.length > 0 };
  }

  private requestFor(toolChoice: 'auto' | 'none'): ModelRequest {
    return {
      model: this.profile().main,
      layers: {
        constitution: this.o.innerVoice ? this.texts.constitution + INNER_VOICE_RULE : this.texts.constitution,
        persona: personaLayer(this.texts, !!this.o.innerVoice),
        manual: MANUAL_INDEX,
        known: this.o.known?.() ?? '',
      },
      history: this.history,
      tools: (this.o.tools ?? []).filter((tool) => !tool.images || this.takesImages()).map((tool) => tool.spec),
      toolChoice,
      effort: this.effort,
      cacheKey: `berrycubby:${this.profile().id}:${this.o.character.id}`,
      maxOutputTokens: this.o.maxOutputTokens ?? (this.effort === 'low' ? 4096 : BUILD_OUTPUT_TOKENS),
    };
  }

  /** What they wrote, with a sticker of their library named and whose it is. */
  private wordsOf({ text, sticker }: { text: string; sticker?: SentSticker }): string {
    if (!sticker) return text;
    const whose = sticker.by === this.o.character.id ? `your own sticker "${sticker.name}"` : `a sticker ${sticker.byName} drew, "${sticker.name}"`;
    return [text, `[They sent ${whose}]`].filter(Boolean).join('\n\n');
  }

  /** Appends every queued message as a user item; the last one carries the moment block. */
  private async takeQueued(turn: string) {
    await this.settle();
    const taken = this.queue.splice(0);
    if (!taken.length) return;
    this.silent = this.stickered = false;
    const wakes = await this.o.wakes?.();
    const care = this.crisis.note();
    const withdrawn = [...this.withheld.splice(0), ...taken.flatMap((q) => (q.kind === 'message' ? q.withdrawn ?? [] : []))];
    const since = [...this.passive.splice(0), ...this.toldFailure()];
    for (const [i, p] of taken.entries()) {
      const last = i === taken.length - 1;
      const said = p.kind === 'message' ? this.wordsOf(p) || '(no words)' : this.eventText(p);
      const at = p.kind === 'message' ? p.context : this.o.here?.();
      const body = last
        ? userItemText(said, momentBlock({
            now: this.o.clock.now(),
            timeZone: this.o.timeZone,
            locale: this.o.locale?.(),
            lastHerAt: this.lastHerAt,
            context: at,
            place: this.o.place?.(),
            body: this.o.body?.(at?.room),
            wakes,
            since,
            withdrawn,
          }))
        : said;
      const text = last && care ? `${body}\n\n${care}` : body;
      if (p.kind === 'message') {
        this.byMessage = true;
        this.unread.push(p.id);
        await this.appendItem({ type: 'message', role: 'user', text, ...(p.pictures && { pictures: await this.shown(p.pictures) }), meta: { ...this.meta(turn, 'user'), at: p.at, perception: p.id, message: p.id } });
      } else {
        await this.appendItem({ type: 'message', role: 'user', text, meta: { ...this.meta(turn, 'system'), at: p.at, perception: perceptionId(p) } });
      }
    }
    this.fadePictures(turn);
  }

  private shown(pictures: Picture[]): Promise<Picture[]> {
    return Promise.all(pictures.map(async (p) => {
      const data = p.id ? await this.o.pictures?.read(p.id) : null;
      return data ? { ...p, url: data.still ?? data.url } : p;
    }));
  }

  /** A history from the log, with the newest pictures in front of her again. */
  private async inView(history: Item[]): Promise<Item[]> {
    let left = PICTURES_KEPT;
    const out = [...history];
    for (let i = out.length - 1; i >= 0 && left > 0; i--) {
      const item = out[i];
      if (item.type !== 'message' || !item.pictures?.length) continue;
      left -= item.pictures.length;
      out[i] = { ...item, pictures: await this.shown(item.pictures) };
    }
    return out;
  }

  /** Older pictures give way to her notes; those of the running turn stay. */
  private fadePictures(turn: string) {
    const held = this.history.reduce((n, item) => n + (item.type === 'message' ? (item.pictures ?? []).filter((p) => p.url).length : 0), 0);
    if (held <= PICTURES_MAX) return;
    let kept = 0;
    this.history = [...this.history].reverse().map((item): Item => {
      if (item.type !== 'message' || !item.pictures?.length) return item;
      kept += item.pictures.length;
      return kept <= PICTURES_KEPT || item.meta.turn === turn ? item : { ...item, pictures: item.pictures.map(({ url: _, ...p }) => p) };
    }).reverse();
  }

  /** They tapped to try again: she learns why the last try failed, on the same message, and what they already have from her. */
  private async takeRetry(turn: string) {
    const asked = this.history.findLast((item) => item.type === 'message' && item.role === 'user');
    const why = asked ? this.toldFailure() : [];
    if (!asked || !why.length) return;
    const { source, perception } = asked.meta;
    // Earlier tries left their own notes on the message, so what she said counts from the message itself.
    const from = this.history.findIndex((item) => item === asked || (!!perception && item.meta.perception === perception));
    const answered = this.history.slice(from).some((item) => item.type === 'message' && item.role === 'assistant');
    const on = answered ? ' What you said since their message did reach them, so do not greet, apologize or announce it again: go on with what was left, and speak when there is something new.' : '';
    await this.appendItem({ type: 'message', role: 'user', text: `[They tapped to try again. ${why.join(' ')}${on}]`, meta: { ...this.meta(turn, source), ...(perception && { perception }) } });
  }

  /** The reason of the last failure, once. */
  private toldFailure(): string[] {
    const failure = this.failure;
    this.failure = null;
    const why = failure && WHY_FAILED[failure.code];
    return why ? [`${why} They saw that it failed (${clockTime(failure.at)}).`] : [];
  }

  private eventText(p: Exclude<TurnPerception, { kind: 'message' }>): string {
    if (p.kind === 'wake') return `[You woke up, as you planned. Your note: "${p.note}". Say something, do something quietly, or nothing.]`;
    if (p.kind === 'greeting') return '[They opened the app for the first time today.]';
    const line = this.items.get(p.request)?.line;
    const asked = line?.t === 'consent' ? `"${line.question}" (${line.tool})` : p.request;
    return p.granted ? `[They allowed what you asked: ${asked}. It ran, and the result is: ${p.outcome ?? 'done'}]` : `[They declined what you asked: ${asked}. Nothing was changed.]`;
  }

  /** After a resume, calls with no output are run again (§5.3). */
  private async runDanglingCalls(turn: string) {
    const answered = new Set(this.history.flatMap((item) => (item.type === 'tool-output' ? [item.call] : [])));
    for (const item of this.history.slice()) {
      if (item.type === 'tool-call' && !answered.has(item.call)) await this.runCall(turn, item);
    }
  }

  private async runCall(turn: string, call: Extract<Item, { type: 'tool-call' }>) {
    if (WORK.test(call.name)) {
      this.working = true;
      this.emit({ kind: 'working' });
    }
    const from = this.o.clock.now();
    const key = hashObject([this.o.stableCallKeys ? 'demo' : this.ref?.session, call.call]).slice(0, 28);
    const result = await this.execute(call.name, call.args, { turn, key, byMessage: this.byMessage });
    if (result.effort && EFFORTS.indexOf(result.effort) > EFFORTS.indexOf(this.effort)) this.effort = result.effort;
    if (result.consent && this.ref) {
      const request = `consent_${key}`;
      result.ok = false;
      result.output = `waiting for consent: ${request}`;
      if (!this.items.has(request)) {
        const line: ConsentLine = { t: 'consent', at: this.nowIso(), request, key, tool: call.name, args: call.args, ...result.consent };
        await this.write(line);
        this.register(line, this.ref).shown = JSON.stringify({ state: 'open' });
        this.emit({ kind: 'consent-request', request, question: line.question, tool: line.tool, about: line.about });
      }
    }
    if (result.doing !== undefined) {
      this.working = true;
      this.emit({ kind: 'doing', text: result.doing });
    }
    if (result.silent) this.silent = true;
    if (result.pictured) {
      const { id, text } = result.pictured;
      await this.write({ t: 'pictured', at: this.nowIso(), picture: id, text });
      this.history = this.history.map((item) => (item.type === 'message' && item.pictures?.some((p) => p.id === id) ? { ...item, pictures: item.pictures.map((p) => (p.id === id ? { ...p, note: text } : p)) } : item));
    }
    if (result.sticker) {
      if (this.arriving > 0 || this.queue.some((p) => p.kind === 'message')) {
        result.ok = false;
        result.output = 'Not sent: they wrote first.';
      } else {
        const message = `msg_${key}`;
        await this.write({ t: 'sticker', at: this.nowIso(), turn, message, sticker: result.sticker });
        this.stickered = true;
        this.lastHerAt = this.o.clock.now();
        this.emit({ kind: 'sticker', message, sticker: result.sticker, turn });
      }
    }
    if (result.undo) await this.offerUndo(key, result.undo);
    const output = result.output.length > OUTPUT_LIMIT ? `${result.output.slice(0, OUTPUT_LIMIT)}\n[cut at ${OUTPUT_LIMIT} characters]` : result.output;
    await this.appendItem({ type: 'tool-output', call: call.call, ok: result.ok, output, ...(result.picture && { picture: result.picture }), meta: this.meta(turn, 'tool') }, this.o.clock.now() - from);
    const act = result.ok ? memoryAct(call.name, call.args) : undefined;
    if (act) this.emit({ kind: 'memory', id: memoryActId(call), act });
    this.emit({ kind: 'act', call: call.call, tool: call.name, summary: call.name, ok: result.ok });
  }

  private async execute(name: string, rawArgs: string, ctx: ToolContext): Promise<ToolResult> {
    const tool = (this.o.tools ?? []).find((t) => t.spec.name === name);
    if (!tool) return { ok: false, output: `Unknown tool ${name}` };
    const args = parseArgs(rawArgs, tool.spec.parameters);
    if (!args.ok) return { ok: false, output: args.error };
    try {
      return await tool.run(args.value, new AbortController().signal, ctx);
    } catch (error) {
      return { ok: false, output: error instanceof Error ? error.message : 'Tool failed' };
    }
  }

  private async failed(error: unknown) {
    // Also when she already said something in this turn: the rest of it can be tried again.
    const replyTo = this.history.findLast((item) => item.type === 'message' && item.role === 'user' && item.meta.source === 'user')?.meta.perception;
    const quiet = this.quiet();
    if (!(error instanceof ModelError)) {
      console.warn('[agent] model call failed', error);
      if (!quiet) await this.notice('reply-failed', replyTo);
      return;
    }
    const code: NoticeCode =
      error.kind === 'auth' ? (error.noKey ? 'no-key' : 'bad-key')
      : error.kind === 'network' ? 'unreachable'
      : error.kind === 'overloaded' ? 'provider-busy'
      : error.kind === 'rate-limit' ? 'rate-limited'
      : 'reply-failed';
    if (error.kind === 'auth') this.setStatus('needs-key');
    else if (code === 'unreachable') this.setStatus('offline');
    if (!quiet) this.failure = { code, at: this.nowIso() };
    if (!quiet) await this.notice(code, replyTo);
  }

  // ─── compaction (§5.4) ─────────────────────────────────────────────────

  private threshold(model: string) {
    return compactionThreshold(capabilityFor(this.o.client.kind, model).contextWindow, this.o.compactionCap);
  }

  private async maybeCompact(turn: string) {
    const req = this.requestFor('auto');
    if (this.recompact || requestTokens(req) > this.threshold(req.model)) await this.compactNow(turn);
  }

  private async compactNow(turn: string, force = false) {
    if (!this.ref) return;
    const source = this.recompact ? readHistory(await this.o.log.read(this.ref), { ignoreCompaction: true }) : this.history;
    const main = this.requestFor('none');
    const threshold = this.threshold(main.model);
    if (!force && !this.recompact && requestTokens({ ...main, history: source }) <= threshold) return;
    const base = { ...main, model: this.profile().aux, history: source };
    let items: Item[];
    try {
      items = await compact(base, this.o.client, this.meta(turn, 'system'), new AbortController().signal);
    } catch (error) {
      console.warn('[agent] compaction failed; dropping the oldest turns', error);
      items = dropOldestTurns(source, (history) => requestTokens({ ...main, history }) <= threshold);
    }
    this.history = items;
    this.recompact = false;
    await this.write({ t: 'compaction', at: this.nowIso(), items: items.map(withoutBytes) });
  }

  // ─── helpers ───────────────────────────────────────────────────────────

  private profile(): ModelProfile {
    return typeof this.o.profile === 'function' ? this.o.profile() : this.o.profile;
  }

  private async notice(code: NoticeCode, replyTo?: string) {
    await this.write({ t: 'notice', at: this.nowIso(), code, ...(replyTo ? { replyTo } : {}) });
    this.emit({ kind: 'notice', level: code === 'no-key' ? 'info' : 'warning', code, ...(replyTo ? { replyTo } : {}) });
  }

  private waiting(): Set<string> {
    return new Set(this.queue.flatMap((p) => (p.kind === 'message' ? [p.id] : [])));
  }

  private lastUserMessage(): string | undefined {
    for (let i = this.history.length - 1; i >= 0; i--) {
      const item = this.history[i];
      if (item.type === 'message' && item.role === 'assistant') return undefined;
      if (item.type === 'message' && item.role === 'user') return item.meta.perception;
    }
    return undefined;
  }

  /** The turn answers nobody: she started it herself. */
  private quiet(): boolean {
    const last = this.history.findLast((item) => item.type === 'message' && item.role === 'user');
    return selfStarted(last?.meta.perception);
  }

  private lastUserSource(): Meta['source'] | undefined {
    return this.history.findLast((item) => item.type === 'message' && item.role === 'user')?.meta.source;
  }

  private async appendItem(item: Item, ms?: number) {
    this.history.push(item);
    await this.writeItem(item, ms);
  }

  private async writeItem(item: Item, ms?: number) {
    await this.write({ t: 'item', item: withoutBytes(item), ...(ms !== undefined && { ms }) });
  }

  private takesImages() {
    return capabilityFor(this.o.client.kind, this.profile().main).imageInput;
  }

  private write(line: LogLine): Promise<void> {
    const ref = this.ref;
    if (!ref) return Promise.resolve();
    this.writes = this.writes.then(() => this.o.log.append(ref, line)).catch((error) => console.warn('[agent] log write failed', error));
    return this.writes;
  }

  private meta(turn: string, source: Meta['source']): Meta {
    return { turn, at: this.nowIso(), source };
  }

  private nowIso() {
    return new Date(this.o.clock.now()).toISOString();
  }

  private setStatus(status: MindStatus) {
    this.currentStatus = status;
  }

  private emit(event: MindEvent) {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        console.warn('[agent] listener failed', error);
      }
    }
  }
}

/** The log keeps what a picture is, never its bytes. */
function withoutBytes(item: Item): Item {
  if (item.type === 'tool-output' && item.picture) return { ...item, picture: { w: item.picture.w, h: item.picture.h } };
  if (item.type === 'message' && item.pictures) return { ...item, pictures: item.pictures.map(({ url: _, ...p }) => p) };
  return item;
}

function lastHerTime(lines: LogLine[]): number | undefined {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.t === 'item' && line.item.type === 'message' && line.item.role === 'assistant') return Date.parse(line.item.meta.at);
  }
  return undefined;
}

function clockTime(iso: string) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
