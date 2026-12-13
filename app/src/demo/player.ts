/**
 * The demo's player (design_agent §4.10), apart from the app so it can be
 * tested: it plays her recorded calls line by line, or records the real
 * model's, and says when the next line may be sent.
 *
 * A line's calls are every model call from the line being sent until she
 * stops: her turn, and the turns a consent answer starts after it. Each call
 * says how it began, so a replay that is answered otherwise stops.
 */
import { abortError, isAbortError } from '../agent/foundation/clock';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../agent/model/types';
import { delayBefore, givenOutputs, kept, type DemoCall, type DemoRecording, type TurnStart } from './recording';
import type { ScriptLine } from './script';

export type DemoNote = 'not_the_line' | 'off_script';

export type DemoPhase = 'loading' | 'ready' | 'moving' | 'playing' | 'following' | 'waiting' | 'done' | 'off' | 'missing';

/** How a request began: a turn's first call says what started it; a call after tool outputs is null. */
export function turnStart(req: Pick<ModelRequest, 'history'>): TurnStart | null {
  const last = req.history[req.history.length - 1];
  if (!last || last.type !== 'message') return null;
  if (last.meta.source === 'user') return 'user';
  if (last.text.startsWith('[They allowed')) return 'allowed';
  if (last.text.startsWith('[They declined')) return 'declined';
  return 'other';
}

/** Whether the tool outputs a request gives include a consent she asked for: her turn ends waiting for the answer. */
/** The words of the user's message a request ends with. */
function lastWords(req: Pick<ModelRequest, 'history'>): string {
  const last = req.history[req.history.length - 1];
  // Without the moment the app adds to every message: a replay adds its own.
  return last?.type === 'message' ? last.text.split('\n\n[moment]\n')[0] : '';
}

function asksConsent(req: Pick<ModelRequest, 'history'>): boolean {
  for (let i = req.history.length - 1; i >= 0; i--) {
    const item = req.history[i];
    if (item.type !== 'tool-output') return false;
    if (item.output.startsWith('waiting for consent')) return true;
  }
  return false;
}

const same = (a: boolean[], b: boolean[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export interface PlayerOptions {
  /** The lines to play, with their recorded calls; or, recording, the lines so far. */
  recording: DemoRecording;
  /** Recording: the real model. */
  live?: ModelAdapter;
  /** Recording: the first line taken live; the lines before it play as recorded. */
  liveFrom?: number;
  /** The app's own notice, never her words (PRINCIPLES §2.2): a typed message, or the demo stopping. */
  note: (what: DemoNote) => void;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /** The number of lines the viewer has finished, restored after a reload. */
  line?: number;
  /** A reload cut a line short: it cannot go on as recorded. */
  cut?: boolean;
  total: number;
  onChange: () => void;
  /** Recording: something was taken; save it. */
  onTaken?: () => void;
}

export class DemoPlayer {
  phase: DemoPhase;
  /** The next line to send. */
  line: number;
  /** The line whose calls are playing, until the next one is sent. */
  private current: number | null = null;
  private pending: number | null = null;
  private call = 0;
  /** Recording: whether this turn asked the user first. */
  private asked = false;
  /** Recording: the follow-up being taken. */
  private said: string | null = null;
  /** Replay: the follow-up to send next, and whether it has been sent. */
  private followUp: string | null = null;
  private following = false;

  constructor(private readonly o: PlayerOptions) {
    this.line = o.line ?? 0;
    this.phase = o.cut ? 'off' : this.line >= o.total ? 'done' : 'ready';
    // Recording, after a reload: the author may still write more for the last line.
    if (this.liveAt(this.line - 1) && !o.cut) this.current = this.line - 1;
  }

  /** Recording: whether a line is taken from the real model rather than played. */
  private liveAt(line: number | null): boolean {
    return !!this.o.live && line !== null && line >= 0 && line >= (this.o.liveFrom ?? 0);
  }

  get recording() {
    return !!this.o.live;
  }

  get total() {
    return this.o.total;
  }

  private set(phase: DemoPhase) {
    this.phase = phase;
    this.o.onChange();
  }

  /** The time lapse before a line has started. */
  moving() {
    this.set('moving');
  }

  /** The line is being sent now; its turn's first call belongs to it. */
  begin(line: number, words: ScriptLine) {
    this.pending = line;
    if (this.liveAt(line)) this.o.recording.lines[line] = { ...words, calls: [] };
    this.set('playing');
  }

  private off() {
    this.current = this.pending = null;
    this.o.note('off_script');
    this.set('off');
  }

  /** Her turn ended; a consent may still be answered, else the line is done. */
  private turnEnded(waiting: boolean) {
    if (waiting) return this.set('waiting');
    this.line = (this.current ?? this.line) + 1;
    this.set(this.line >= this.o.total ? 'done' : 'ready');
  }

  async *stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const start = turnStart(req);
    if (start === 'user' && this.following) {
      // The follow-up the app sent: the line goes on.
      this.following = false;
    } else if (start === 'user' && this.pending === null && this.liveAt(this.current)) {
      // Recording: the author wrote more after the line; it belongs to the line.
      this.said = lastWords(req);
      this.line = this.current!;
      this.set('playing');
    } else if (start === 'user') {
      if (this.pending === null) {
        // A typed message: the app says so, she stays quiet, and the script goes on.
        this.o.note('not_the_line');
        yield { kind: 'done', stop: 'end' };
        return;
      }
      this.current = this.pending;
      this.pending = null;
      this.call = 0;
    } else if (start === 'other' || this.current === null) {
      // A turn the script did not start: she stays quiet.
      yield { kind: 'done', stop: 'end' };
      return;
    }
    if (start === 'allowed' || start === 'declined') this.set('playing');
    if (this.liveAt(this.current)) yield* this.record(this.o.live!, req, start, signal);
    else yield* this.play(req, start, signal);
  }

  private async *play(req: ModelRequest, start: TurnStart | null, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const calls = this.o.recording.lines[this.current!]?.calls ?? [];
    const taken = calls[this.call];
    if (!taken || (taken.start ?? null) !== start || !same(givenOutputs(req), taken.outputs)) {
      this.off();
      yield { kind: 'done', stop: 'end' };
      return;
    }
    this.call++;
    let last = 0;
    try {
      for (const { t, event } of taken.events) {
        await this.o.sleep(delayBefore(event, t - last), signal);
        last = t;
        yield event;
        if (event.kind === 'done' && event.stop !== 'tool-calls') {
          const next = calls[this.call];
          if (next?.said) {
            this.followUp = next.said;
            this.set('following');
          } else this.turnEnded(!!next);
        }
      }
    } catch (error) {
      // The viewer wrote while she was speaking: the line cannot go on as recorded.
      if (isAbortError(error)) this.off();
      throw error;
    }
  }

  private async *record(live: ModelAdapter, req: ModelRequest, start: TurnStart | null, signal: AbortSignal): AsyncIterable<ModelEvent> {
    if (start) this.asked = false;
    if (asksConsent(req)) this.asked = true;
    const calls = this.o.recording.lines[this.current!].calls;
    const said = start === 'user' ? this.said : null;
    const taken: DemoCall = { ...(start && { start }), ...(said && { said }), outputs: givenOutputs(req), events: [] };
    calls.push(taken);
    const began = Date.now();
    let ended = false;
    try {
      for await (const event of live.stream(req, signal)) {
        if (kept(event)) taken.events.push({ t: Date.now() - began, event });
        if (event.kind === 'done' && event.stop !== 'tool-calls') ended = true;
        yield event;
      }
    } catch (error) {
      // Only calls that finish are kept: a retry takes this one's place, and
      // a retried first call still belongs to the line.
      calls.splice(calls.indexOf(taken), 1);
      if (start === 'user') this.pending = this.current;
      throw isAbortError(error) ? abortError() : error;
    }
    if (said) this.said = null;
    this.o.onTaken?.();
    if (ended) this.turnEnded(this.asked);
  }

  /** Replay: the follow-up to send now, once her words have arrived; the line goes on with it. */
  takeFollowUp(): string | null {
    if (this.phase !== 'following' || !this.followUp) return null;
    const text = this.followUp;
    this.followUp = null;
    this.following = true;
    this.set('playing');
    return text;
  }
}
