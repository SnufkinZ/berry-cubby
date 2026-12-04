/**
 * Her wakes and the daily greeting (design_agent §4.11, §4.12): the turns
 * that start without the user, and the limits that hold whatever she asks
 * for. Wakes live in one file per character.
 */
import type { Clock } from '../foundation/clock';
import type { Random } from '../foundation/random';
import type { Files } from '../log/files';
import type { Perception } from '../mind';
import type { TypeName } from '../../protocol/persistence';
import type { Note } from '../../notifications/rules';

export type When =
  | { at: string }
  | { trigger: 'room-opened'; room: string }
  | { trigger: 'record-changed'; type: TypeName; id?: string | null }
  | { trigger: 'idle'; hours: number };

export interface WakeRequest {
  note: string;
  when: When;
  repeat?: 'daily';
  /** Time wakes: the user asked for this time, so the minimum gap does not hold it back. */
  asked?: boolean;
  /** Time wakes: the text of a notification, written now (design_notifications). */
  notify?: string;
  expires?: string;
}
export interface Wake extends WakeRequest {
  id: string;
  setAt: number;
  expiresAt: number;
  /** Time wakes: the next time, in milliseconds. */
  due?: number;
  /** Trigger wakes: when the trigger came, while the minimum gap holds it back. */
  came?: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const LIMITS = { perDay: 6, pending: 10, gapMs: 30 * 60_000, repeating: 3, lateMs: 12 * HOUR, daysKept: 7 } as const;
/** A daily wake's notifications are scheduled this far ahead: the app may stay closed. */
const DAYS_AHEAD = 7;
/** A local day starts at 04:00, as a session's does (§4.7). */
const DAY_START = 4 * HOUR;

export interface WakeSources {
  files: Files;
  path: string;
  clock: Clock;
  random: Random;
  /** Starts a turn. */
  fire(p: Extract<Perception, { kind: 'wake' | 'greeting' }>): void;
  /** This character is the chosen one and has a key. */
  ready(): Promise<boolean>;
  /** When the user last wrote. */
  lastUserAt(): Promise<number | undefined>;
  greeting(): Promise<boolean>;
  /** The user's limits; the defaults without it. */
  limits?: () => { perDay: number; gapMs: number };
  /** Her wakes changed. */
  onChange?: () => void;
  zone?: () => string;
  timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
}

interface State {
  wakes: Wake[];
  /** Self-started turns of the last days. */
  started: number[];
  skipped: string[];
  /** The last local day that was greeted. */
  greeted?: string;
  /** The time zone the due times were worked out in. */
  zone?: string;
}

export const localDay = (ms: number) => {
  const d = new Date(ms - DAY_START);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};
const nextDay = (ms: number) => {
  const d = new Date(ms);
  d.setDate(d.getDate() + 1);
  return d.getTime();
};
const stamp = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}${d.getSeconds() ? `:${p(d.getSeconds())}` : ''}`;
};
const cap = <T>(list: T[], n: number) => list.slice(-n);

export class Wakes {
  private state: State = { wakes: [], started: [], skipped: [] };
  private loaded: Promise<void> | null = null;
  private tail: Promise<void> = Promise.resolve();
  /** The wake whose notification was tapped goes first. */
  private tappedId: string | null = null;
  private timer: unknown = null;
  private closed = false;
  /** The day the app was opened on, until it is greeted. */
  private openedDay: string | null = null;

  constructor(private readonly s: WakeSources) {}

  // ─── her side ──────────────────────────────────────────────────────────

  set(r: WakeRequest): Promise<{ ok: true; id: string } | { ok: false; limit: string }> {
    return this.serial(async () => {
      const now = this.s.clock.now();
      this.dropExpired(now);
      const refuse = (limit: string) => ({ ok: false as const, limit });
      const { wakes, started } = this.state;
      const { perDay, gapMs } = this.limits;
      if (wakes.length >= LIMITS.pending) return refuse(`pending wakes: at most ${LIMITS.pending}`);
      if (r.asked && !('at' in r.when)) return refuse('only a time can be asked for');
      if (r.notify !== undefined && !('at' in r.when)) return refuse('only time wakes notify');
      if (r.repeat && !('at' in r.when)) return refuse('only time wakes repeat');
      if (r.repeat && wakes.filter((w) => w.repeat).length >= LIMITS.repeating) return refuse(`repeating wakes: at most ${LIMITS.repeating}`);
      const wake: Wake = { ...r, id: this.s.random.id('wake'), setAt: now, expiresAt: now + LIMITS.daysKept * DAY };
      if ('at' in r.when) {
        let due = Date.parse(r.when.at);
        if (Number.isNaN(due)) return refuse('at must be a local time like 2026-12-04T09:00');
        while (r.repeat && due <= now) due = nextDay(due);
        if (due <= now) return refuse('that time has passed');
        const near = (a: number, b: number) => Math.abs(a - b) < gapMs;
        const clash = (w: Wake) => {
          if (w.due === undefined) return false;
          if (near(w.due, due)) return true;
          if (!w.repeat && !r.repeat) return false;
          const apart = Math.abs(w.due - due) % DAY;
          return Math.min(apart, DAY - apart) < gapMs && (!!w.repeat && w.due <= due || !!r.repeat && due <= w.due);
        };
        const other = r.asked ? undefined : wakes.find(clash);
        if (other) return refuse(`minimum gap: ${gapMs / 60_000} minutes between wakes (${other.id} is at ${stamp(other.due!)})`);
        if (!r.asked && !r.repeat && due < this.gapEnd()) return refuse(`minimum gap: ${gapMs / 60_000} minutes after your last self-started turn; the earliest time is ${stamp(Math.ceil(this.gapEnd() / 60_000) * 60_000)}`);
        const day = localDay(due);
        const planned = wakes.filter((w) => w.due !== undefined && (localDay(w.due) === day || (w.repeat && w.due <= due && w.expiresAt >= due))).length;
        const had = started.filter((at) => localDay(at) === day).length;
        if (planned + had >= perDay) return refuse(`self-started turns per day: at most ${perDay}`);
        wake.due = due;
        wake.expiresAt = Math.max(wake.expiresAt, due + LIMITS.lateMs);
      }
      if (r.expires !== undefined) {
        wake.expiresAt = Date.parse(r.expires);
        if (Number.isNaN(wake.expiresAt) || wake.expiresAt <= (wake.due ?? now)) return refuse('expires must be later than the wake');
      }
      wakes.push(wake);
      await this.save();
      this.schedule();
      return { ok: true as const, id: wake.id };
    });
  }

  list(): Promise<Wake[]> {
    return this.serial(async () => {
      this.dropExpired(this.s.clock.now());
      return [...this.state.wakes];
    });
  }

  cancel(id: string): Promise<boolean> {
    return this.serial(async () => {
      const before = this.state.wakes.length;
      this.state.wakes = this.state.wakes.filter((w) => w.id !== id);
      await this.save();
      this.schedule();
      return this.state.wakes.length < before;
    });
  }

  /** For the moment block: what she missed, once, and how many self-started turns are left today. */
  moment(): Promise<{ skipped: string[]; left: number }> {
    return this.serial(async () => {
      const skipped = this.state.skipped;
      if (skipped.length) {
        this.state.skipped = [];
        await this.save();
      }
      return { skipped, left: this.left(this.s.clock.now()) };
    });
  }

  /** A line for her next moment block. */
  tell(line: string): Promise<void> {
    return this.serial(async () => {
      this.state.skipped = cap([...this.state.skipped, line], LIMITS.pending);
      await this.save();
    });
  }

  // ─── the app's side ────────────────────────────────────────────────────

  /** A passive perception: the app was opened, or something her triggers wait for. */
  perceive(p: Perception): Promise<void> {
    return this.serial(async () => {
      const now = this.s.clock.now();
      if (p.kind === 'app-opened') this.openedDay = localDay(now);
      for (const w of this.state.wakes) {
        if (w.came !== undefined || 'at' in w.when) continue;
        const { when } = w;
        const came =
          (when.trigger === 'room-opened' && p.kind === 'room-opened' && p.room === when.room) ||
          (when.trigger === 'record-changed' && p.kind === 'record-changed' && p.type === when.type && (!when.id || when.id === p.id));
        if (came) w.came = now;
      }
      await this.step();
    });
  }

  /** A notification was tapped; its wake fires now if it has not yet and the limits allow. */
  tapped(note: string): Promise<void> {
    return this.serial(async () => {
      this.tappedId = note.slice(0, note.lastIndexOf(':'));
      await this.step();
    });
  }

  /** Looks for what is due. */
  tick(): Promise<void> {
    return this.serial(() => this.step());
  }

  /** Nothing fires any more. */
  close() {
    this.closed = true;
    this.stop();
  }

  stop() {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  // ─── firing ────────────────────────────────────────────────────────────

  private async step(): Promise<void> {
    if (this.closed) return;
    if (!(await this.s.ready())) return;
    const now = this.s.clock.now();
    const st = this.state;
    const before = JSON.stringify(st);
    st.started = st.started.filter((at) => now - at < 2 * DAY);
    this.dropExpired(now);
    this.rebase(now);
    for (const w of [...st.wakes]) {
      // Of a daily wake's missed days, only the latest counts.
      while (w.repeat && w.due !== undefined && nextDay(w.due) <= now) w.due = nextDay(w.due);
      if (w.due === undefined || now - w.due < LIMITS.lateMs) continue;
      this.skip(w, `the app was closed at ${stamp(w.due)}`);
      this.passed(w, now);
    }
    const idleSince = st.wakes.some((w) => 'trigger' in w.when && w.when.trigger === 'idle') ? await this.s.lastUserAt() : undefined;
    const dueAt = (w: Wake): number | undefined => {
      if (w.due !== undefined) return w.due;
      if (w.came !== undefined) return w.came;
      return 'trigger' in w.when && w.when.trigger === 'idle' ? Math.max(idleSince ?? 0, idleSince === undefined ? w.setAt : 0) + w.when.hours * HOUR : undefined;
    };
    const ready = st.wakes.flatMap((w) => {
      const at = dueAt(w);
      return at !== undefined && at <= now ? [{ w, at }] : [];
    }).sort((a, b) => Number(b.w.id === this.tappedId) - Number(a.w.id === this.tappedId) || a.at - b.at);

    let fired: Parameters<WakeSources['fire']>[0] | undefined;
    if (ready.length && this.left(now) === 0) {
      for (const { w } of ready) {
        this.skip(w, 'no self-started turns were left that day');
        this.passed(w, now);
      }
    }
    const next = this.left(now) === 0 ? undefined : this.gapEnd() <= now ? ready[0] : ready.find(({ w }) => w.asked);
    if (next) {
      const { w, at } = next;
      fired = { kind: 'wake', wake: `${w.id}:${at}`, note: w.note, at: new Date(now).toISOString() };
      this.passed(w, now);
    }
    const today = localDay(now);
    if (this.openedDay !== null && this.openedDay !== today) this.openedDay = null;
    if (this.openedDay !== null) {
      // A wake on opening says hello well enough; the day is not greeted twice.
      if (fired) st.greeted = today;
      if (st.greeted === today) this.openedDay = null;
      else if (this.left(now) > 0 && this.gapEnd() <= now && (await this.s.greeting())) {
        st.greeted = today;
        this.openedDay = null;
        fired = { kind: 'greeting', id: `greeting:${today}`, at: new Date(now).toISOString() };
      }
    }
    if (fired) {
      st.started.push(now);
      this.tappedId = null;
    }
    // Saved before the turn starts, so a wake never fires twice.
    if (JSON.stringify(st) !== before) await this.save();
    if (fired) this.s.fire(fired);
    this.schedule(idleSince);
  }

  private left(now: number) {
    const today = localDay(now);
    return Math.max(0, this.limits.perDay - this.state.started.filter((at) => localDay(at) === today).length);
  }

  private gapEnd() {
    return Math.max(0, ...this.state.started) + this.limits.gapMs;
  }

  /** A wake has had its turn: a daily one moves on, any other is removed. */
  private passed(w: Wake, now: number) {
    if (w.repeat && w.due !== undefined) {
      do w.due = nextDay(w.due);
      while (w.due <= now);
      if (w.due <= w.expiresAt) return;
    }
    this.state.wakes = this.state.wakes.filter((x) => x !== w);
  }

  /** After a change of time zone, times mean the new local time. */
  private rebase(now: number) {
    const zone = this.s.zone?.();
    if (!zone || zone === this.state.zone) return;
    const moved = this.state.zone !== undefined;
    this.state.zone = zone;
    if (!moved) return;
    for (const w of this.state.wakes) {
      if (w.due === undefined || !('at' in w.when)) continue;
      const said = new Date(w.when.at);
      if (!w.repeat) {
        w.expiresAt += Math.max(0, said.getTime() - w.due);
        w.due = said.getTime();
        continue;
      }
      const due = new Date(w.due);
      due.setHours(said.getHours(), said.getMinutes(), said.getSeconds(), 0);
      w.due = due.getTime();
      if (w.due <= now) w.due = nextDay(w.due);
    }
  }

  get limits() {
    return this.s.limits?.() ?? LIMITS;
  }

  private skip(w: Wake, why: string) {
    this.state.skipped = cap([...this.state.skipped, `A wake you set was skipped ("${w.note}"): ${why}.`], LIMITS.pending);
  }

  private dropExpired(now: number) {
    this.state.wakes = this.state.wakes.filter((w) => w.expiresAt > now);
  }

  // ─── time and storage ──────────────────────────────────────────────────

  private get timers() {
    return this.s.timers ?? { set: (fn: () => void, ms: number) => setTimeout(fn, ms), clear: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>) };
  }

  /** Sets one timer for the next moment anything could be due. It only runs while the app does. */
  private schedule(idleSince?: number) {
    this.stop();
    if (this.closed) return;
    const now = this.s.clock.now();
    const gap = this.gapEnd();
    const times = this.state.wakes.flatMap((w) => {
      if (w.due !== undefined) return [w.asked ? w.due : Math.max(w.due, gap)];
      if (w.came !== undefined) return [Math.max(w.came, gap)];
      return 'trigger' in w.when && w.when.trigger === 'idle' ? [Math.max((idleSince ?? w.setAt) + w.when.hours * HOUR, gap)] : [];
    });
    if (!times.length) return;
    const next = Math.min(...times);
    this.timer = this.timers.set(() => {
      this.timer = null;
      void this.tick();
    }, Math.min(HOUR, Math.max(1000, next - now)));
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      this.loaded ??= this.load();
      await this.loaded;
      return work();
    });
    this.tail = run.then(() => undefined, (error) => console.warn('[agent] wakes failed', error));
    return run;
  }

  private async load() {
    const text = await this.s.files.read(this.s.path);
    if (!text) return;
    try {
      this.state = { ...this.state, ...(JSON.parse(text) as State) };
    } catch {
      console.warn('[agent] the wake file could not be read; starting empty');
    }
  }

  private async save() {
    await this.s.files.write(this.s.path, JSON.stringify(this.state));
    this.s.onChange?.();
  }
}

/** The notifications a wake asks for, its next ones only (design_notifications §3). */
export function wakeNotes(w: Wake, title: string, now: number): Note[] {
  if (w.notify === undefined || w.due === undefined) return [];
  const out: Note[] = [];
  for (let at = w.due; at <= w.expiresAt && out.length < DAYS_AHEAD; at = nextDay(at)) {
    if (at > now) out.push({ id: `${w.id}:${at}`, at, title, body: w.notify });
    if (!w.repeat) break;
  }
  return out;
}

/** A wake in her words. */
export function wakeLine(w: Wake): string {
  const { when } = w;
  const what =
    'at' in when ? `at ${stamp(w.due ?? Date.parse(when.at))}${w.repeat ? ', daily' : ''}`
    : when.trigger === 'room-opened' ? `when they open room "${when.room}"`
    : when.trigger === 'record-changed' ? `when ${when.id ? `the ${when.type} ${when.id}` : `a ${when.type}`} changes`
    : `when they have not written for ${when.hours} h`;
  return `${w.id} ${what}, until ${stamp(w.expiresAt)}: ${w.note}${w.notify === undefined ? '' : ` (notification: "${w.notify}")`}`;
}
