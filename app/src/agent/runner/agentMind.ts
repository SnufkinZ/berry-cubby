/**
 * The agent's `Mind` (design_agent §4.1, §5): Codex's turn loop for her.
 * A turn samples, runs the tools the response asked for, and samples again
 * until a response holds no calls or a cap is hit. Messages that arrive
 * mid-turn join it (§5.2); a request still streaming is cancelled and
 * sampled again.
 */
import { isAbortError, type Clock } from '../foundation/clock';
import type { Random } from '../foundation/random';
import { hasCompaction, lineAt, readHistory, readMessages, sessionEnded, unfinishedTurn, untakenMessages, type LogLine, type SessionLog, type SessionRef } from '../log/sessionLog';
import { capabilityFor } from '../model/capabilities';
import { compact, compactionThreshold, dropOldestTurns, requestTokens } from './compaction';
import type { Mind, MindEvent, MindStatus, NoticeCode, Perception, TurnEndReason, Withdrawn } from '../mind';
import type { ModelProfile } from '../model/client';
import { ModelError } from '../model/errors';
import { parseArgs } from '../model/schema';
import type { Item, Meta, ModelAdapter, ModelRequest, ToolSpec } from '../model/types';
import { CONSTITUTION, MANUAL_INDEX, personaLayer, promptVersions, type Character } from '../prompts';
import { momentBlock, userItemText } from './moment';

export interface Tool {
  spec: ToolSpec;
  run(args: unknown, signal: AbortSignal): Promise<{ ok: boolean; output: string }>;
}

export interface AgentMindOptions {
  client: ModelAdapter;
  /** A function when model ids are settings (design_agent §4.12). */
  profile: ModelProfile | (() => ModelProfile);
  character: Character;
  log: SessionLog;
  clock: Clock;
  random: Random;
  hasKey: () => Promise<boolean>;
  tools?: Tool[];
  locale?: () => string;
  timeZone?: string;
  /** Layer 4, `summary.md` (§4.8). */
  known?: () => string;
  maxOutputTokens?: number;
  /** The compaction cap in tokens (§5.4; default 60k). */
  compactionCap?: number;
  /** A new session opened; `previous` has ended (memory pipeline trigger, §5.6). */
  onSessionOpened?: (previous: SessionRef | null) => void;
  /** Messages were deleted from `session` (§5.6 "Deletion"). */
  onDeleted?: (ids: string[], session: SessionRef) => void;
  /** The app was opened (memory pipeline trigger, §5.6). */
  onAppOpened?: () => void;
}

type MessagePerception = Extract<Perception, { kind: 'message' }>;

/** Caps (§5.2). */
export const MAX_SAMPLES = 12;
export const MAX_TOOL_CALLS = 24;
const CARRY_OVER = 6;
const OUTPUT_LIMIT = 4096;

export class AgentMind implements Mind {
  private readonly listeners = new Set<(e: MindEvent) => void>();
  private ref: SessionRef | null = null;
  private history: Item[] = [];
  private lastActivity = 0;
  private lastHerAt: number | undefined;
  private queue: MessagePerception[] = [];
  private passive: string[] = [];
  private running = false;
  private resumeTurn = false;
  private retryFor: string | null = null;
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

  constructor(private readonly o: AgentMindOptions) {}

  // ─── Mind ──────────────────────────────────────────────────────────────

  status(): MindStatus {
    return this.currentStatus;
  }

  subscribe(listener: (e: MindEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  perceive(p: Perception): void {
    void this.start().then(() => this.take(p));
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
    return this.ref ? readMessages(await this.o.log.read(this.ref)) : [];
  }

  /** The messages of the session before the earliest one returned so far (`Conversation.loadEarlier`). */
  async earlier(): Promise<ReturnType<typeof readMessages>> {
    await this.start();
    const sessions = await this.o.log.sessions();
    const current = this.ref ? sessions.findIndex((s) => s.session === this.ref!.session) : sessions.length;
    this.earlierCursor ??= current < 0 ? sessions.length : current;
    while (this.earlierCursor > 0) {
      this.earlierCursor--;
      const shown = readMessages(await this.o.log.read(sessions[this.earlierCursor]));
      if (shown.length) return shown;
    }
    return [];
  }

  /** The session the conversation is in, if one is open and has not ended (§4.7). */
  currentSession(): string | null {
    if (!this.ref || sessionEnded(this.lastActivity, this.o.clock.now())) return null;
    return this.ref.session;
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

  /** Records message deletions in the log of each session they belong to (§4.7). */
  async deleteMessages(ids: string[]): Promise<void> {
    await this.start();
    const wanted = new Set(ids);
    for (const ref of [...(await this.o.log.sessions())].reverse()) {
      if (!wanted.size) break;
      const lines = await this.o.log.read(ref);
      const here = readMessages(lines).map((m) => m.id).filter((id) => wanted.has(id));
      if (!here.length) continue;
      here.forEach((id) => wanted.delete(id));
      const line: LogLine = { t: 'deleted', at: this.nowIso(), ids: here };
      if (this.ref && ref.session === this.ref.session) {
        await this.write(line);
        const after = await this.o.log.read(ref);
        this.history = readHistory(after);
        if (hasCompaction(after)) this.recompact = true;
      } else {
        await this.o.log.append(ref, line);
      }
      this.o.onDeleted?.(here, ref);
    }
  }

  // ─── startup ───────────────────────────────────────────────────────────

  private async load() {
    if (!(await this.o.hasKey())) this.currentStatus = 'needs-key';
    const sessions = await this.o.log.sessions();
    const last = sessions.at(-1);
    if (!last) return;
    const lines = await this.o.log.read(last);
    const lastAt = lines.map(lineAt).filter(Boolean).at(-1);
    this.lastHerAt = lastHerTime(lines);
    if (!lastAt || sessionEnded(Date.parse(lastAt), this.o.clock.now())) return;
    this.ref = last;
    this.history = readHistory(lines);
    this.lastActivity = Date.parse(lastAt);
    this.queue = untakenMessages(lines);
    this.resumeTurn = unfinishedTurn(lines) !== null && this.queue.length === 0;
    if (this.resumeTurn || this.queue.length) queueMicrotask(() => void this.pump());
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
    const shown = readMessages(await this.o.log.read(ref)).filter((m) => m.from !== 'system');
    const recent = shown.slice(-CARRY_OVER);
    const items: Item[] = [];
    for (const m of recent) {
      const meta: Meta = { turn: 'carried', at: m.at, source: m.from === 'user' ? 'user' : 'her', message: m.id };
      const last = items.at(-1);
      // Bubbles of one say travel together as one assistant message.
      if (m.from === 'her' && last?.type === 'message' && last.role === 'assistant' && last.meta.message?.split('#')[0] === m.message) {
        items[items.length - 1] = { ...last, text: `${last.text}\n\n${m.text}` };
      } else {
        items.push({ type: 'message', role: m.from === 'user' ? 'user' : 'assistant', text: m.text, meta });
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
      this.queue.push(p);
      if (this.running && this.request) {
        // A request still streaming is cancelled and sampled again with the message (§5.2).
        this.cancelledForMessage = true;
        this.request.abort();
      }
      void this.pump();
    } else if (p.kind === 'app-opened') {
      this.o.onAppOpened?.();
      this.passive.push(`They opened the app (${clockTime(p.at)}).`);
    } else if (p.kind === 'room-opened') {
      this.passive.push(`They opened room "${p.room}" (${clockTime(p.at)}).`);
    }
  }

  // ─── the turn loop ─────────────────────────────────────────────────────

  private async pump() {
    if (this.running) return;
    while (this.queue.length || this.resumeTurn || this.retryFor) {
      const cause = this.queue.length ? 'message' : this.resumeTurn ? 'resume' : 'retry';
      this.resumeTurn = false;
      this.retryFor = null;
      await this.runTurn(cause);
    }
  }

  private async runTurn(cause: string) {
    this.running = true;
    this.interrupted = false;
    const turn = this.o.random.id('turn');
    await this.ensureSession();
    await this.write({ t: 'turn-start', turn, at: this.nowIso(), cause });
    this.emit({ kind: 'turn-start', turn });
    this.compactedForError = false;
    const reason = await this.loop(turn).catch((error) => {
      console.warn('[agent] turn failed', error);
      return 'failed' as const;
    });
    if (reason === 'done') await this.maybeCompact(turn).catch((error) => console.warn('[agent] compaction failed', error));
    await this.write({ t: 'turn-end', turn, at: this.nowIso(), reason });
    this.running = false;
    this.request = null;
    if (this.currentStatus === 'thinking') this.setStatus('ready');
    this.emit({ kind: 'turn-end', turn, reason });
  }

  private async loop(turn: string): Promise<TurnEndReason> {
    if (!(await this.o.hasKey())) {
      this.setStatus('needs-key');
      await this.takeQueued(turn);
      await this.notice('no-key', this.lastUserMessage());
      return 'failed';
    }
    this.setStatus('thinking');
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
        await this.takeQueued(turn);
        if (samples > MAX_SAMPLES) return 'step-cap';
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
        await this.takeQueued(turn);
        continue;
      }
      if (!result.said && !emptyRetried && this.lastUserMessage()) {
        emptyRetried = true;
        continue;
      }
      if (!result.said) await this.notice('reply-failed', this.lastUserMessage());
      if (this.queue.length) await this.takeQueued(turn);
      else return 'done';
    }
  }

  /** One sampling request. Items are appended only when the response completes. */
  private async sample(turn: string, toolChoice: 'auto' | 'none') {
    const controller = new AbortController();
    this.request = controller;
    this.cancelledForMessage = false;
    const req = this.requestFor(toolChoice);
    const items: Item[] = [];
    const calls: Extract<Item, { type: 'tool-call' }>[] = [];
    const says: { id: string; text: string }[] = [];
    let messageId: string | null = null;
    let usage: Extract<LogLine, { t: 'usage' }> | null = null;
    try {
      for await (const event of this.o.client.stream(req, controller.signal)) {
        switch (event.kind) {
          case 'text-delta':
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
    for (const item of items) await this.appendItem(item);
    if (usage) await this.write(usage);
    if (this.currentStatus === 'offline') this.setStatus('thinking');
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
        constitution: CONSTITUTION,
        persona: personaLayer(this.o.character),
        manual: MANUAL_INDEX,
        known: this.o.known?.() ?? '',
      },
      history: this.history,
      tools: (this.o.tools ?? []).map((tool) => tool.spec),
      toolChoice,
      effort: 'low',
      cacheKey: `berrycubby:${this.profile().id}:${this.o.character.id}`,
      maxOutputTokens: this.o.maxOutputTokens ?? 4096,
    };
  }

  /** Appends every queued message as a user item; the last one carries the moment block. */
  private async takeQueued(turn: string) {
    const taken = this.queue.splice(0);
    for (const [i, p] of taken.entries()) {
      const last = i === taken.length - 1;
      const withdrawn: Withdrawn[] = taken.flatMap((q) => q.withdrawn ?? []);
      const text = last
        ? userItemText(p.text, momentBlock({
            now: this.o.clock.now(),
            timeZone: this.o.timeZone,
            locale: this.o.locale?.(),
            lastHerAt: this.lastHerAt,
            context: p.context,
            since: this.passive.splice(0),
            withdrawn,
          }))
        : p.text;
      await this.appendItem({ type: 'message', role: 'user', text, meta: { ...this.meta(turn, 'user'), at: p.at, perception: p.id, message: p.id } });
    }
  }

  /** After a resume, calls with no output are run again (§5.3). */
  private async runDanglingCalls(turn: string) {
    const answered = new Set(this.history.flatMap((item) => (item.type === 'tool-output' ? [item.call] : [])));
    for (const item of this.history.slice()) {
      if (item.type === 'tool-call' && !answered.has(item.call)) await this.runCall(turn, item);
    }
  }

  private async runCall(turn: string, call: Extract<Item, { type: 'tool-call' }>) {
    const tool = (this.o.tools ?? []).find((t) => t.spec.name === call.name);
    let result: { ok: boolean; output: string };
    if (!tool) {
      result = { ok: false, output: `Unknown tool ${call.name}` };
    } else {
      const args = parseArgs(call.args, tool.spec.parameters);
      if (!args.ok) result = { ok: false, output: args.error };
      else {
        try {
          result = await tool.run(args.value, new AbortController().signal);
        } catch (error) {
          result = { ok: false, output: error instanceof Error ? error.message : 'Tool failed' };
        }
      }
    }
    const output = result.output.length > OUTPUT_LIMIT ? `${result.output.slice(0, OUTPUT_LIMIT)}\n[cut at ${OUTPUT_LIMIT} characters]` : result.output;
    await this.appendItem({ type: 'tool-output', call: call.call, ok: result.ok, output, meta: this.meta(turn, 'tool') });
    this.emit({ kind: 'act', call: call.call, tool: call.name, summary: call.name, ok: result.ok });
  }

  private async failed(error: unknown) {
    const replyTo = this.lastUserMessage();
    if (!(error instanceof ModelError)) {
      console.warn('[agent] model call failed', error);
      await this.notice('reply-failed', replyTo);
      return;
    }
    const code: NoticeCode =
      error.kind === 'auth' ? (error.noKey ? 'no-key' : 'bad-key')
      : error.kind === 'network' || error.kind === 'overloaded' ? 'unreachable'
      : error.kind === 'rate-limit' ? 'rate-limited'
      : 'reply-failed';
    if (error.kind === 'auth') this.setStatus('needs-key');
    else if (code === 'unreachable') this.setStatus('offline');
    await this.notice(code, replyTo);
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
    await this.write({ t: 'compaction', at: this.nowIso(), items });
  }

  // ─── helpers ───────────────────────────────────────────────────────────

  private profile(): ModelProfile {
    return typeof this.o.profile === 'function' ? this.o.profile() : this.o.profile;
  }

  private async notice(code: NoticeCode, replyTo?: string) {
    await this.write({ t: 'notice', at: this.nowIso(), code, ...(replyTo ? { replyTo } : {}) });
    this.emit({ kind: 'notice', level: code === 'no-key' ? 'info' : 'warning', code, ...(replyTo ? { replyTo } : {}) });
  }

  private lastUserMessage(): string | undefined {
    for (let i = this.history.length - 1; i >= 0; i--) {
      const item = this.history[i];
      if (item.type === 'message' && item.role === 'assistant') return undefined;
      if (item.type === 'message' && item.role === 'user') return item.meta.perception;
    }
    return undefined;
  }

  private async appendItem(item: Item) {
    this.history.push(item);
    await this.write({ t: 'item', item });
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
