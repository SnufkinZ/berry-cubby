/**
 * Local notifications (design_notifications): keeps the phone's queue equal
 * to what is wanted and the user's rules allow. The caller's list is the
 * truth; the queue is a copy.
 */
import type { Clock } from '../agent/foundation/clock';
import { applyRules, type Note, type Rules } from './rules';

export type Permission = 'granted' | 'denied' | 'not-asked' | 'unsupported';
export type Source = 'wakes';
export interface Tap {
  source: Source;
  id: string;
}

/** The phone's own queue. Ids are `source/id`. */
export interface Phone {
  permission(): Promise<Permission>;
  ask(): Promise<'granted' | 'denied'>;
  scheduled(): Promise<Note[]>;
  schedule(note: Note): Promise<void>;
  cancel(id: string): Promise<void>;
  /** Ids of the notifications the phone's list shows now. */
  presented(): Promise<string[]>;
  dismiss(id: string): Promise<void>;
  /** May deliver one tap more than once. */
  onTap(listener: (id: string, key: string) => void): () => void;
  /** Since when the app is open; null while it is in the background. */
  activeSince(): number | null;
}

/** What was handed to the phone, to know later what has appeared. */
export interface Ledger {
  scheduled: { id: string; at: number }[];
  shown: number[];
}

const KEEP_SHOWN_MS = 3 * 86_400_000;

export class LocalNotifications {
  private tail: Promise<unknown> = Promise.resolve();
  private ledger: Ledger | null = null;
  private readonly tapped = new Set<string>();

  constructor(
    private readonly phone: Phone,
    private readonly o: {
      clock: Clock;
      settings(): Promise<Rules & { on: boolean }>;
      loadLedger(): Promise<Ledger | null>;
      saveLedger(ledger: Ledger): Promise<void>;
    },
  ) {}

  permission() {
    return this.phone.permission();
  }

  ask() {
    return this.phone.ask();
  }

  sync(source: Source, wanted: Note[]): Promise<void> {
    return this.serial(async () => {
      if ((await this.phone.permission()) === 'unsupported') return;
      const prefix = `${source}/`;
      const { kept } = await this.judge(wanted);
      const on = (await this.o.settings()).on && (await this.phone.permission()) === 'granted';
      const want = new Map((on ? kept : []).map((n) => [prefix + n.id, { ...n, id: prefix + n.id }]));
      for (const have of await this.phone.scheduled()) {
        if (!have.id.startsWith(prefix)) continue;
        const same = want.get(have.id);
        if (same && same.at === have.at && same.title === have.title && same.body === have.body) want.delete(have.id);
        else await this.phone.cancel(have.id);
      }
      for (const note of want.values()) await this.phone.schedule(note);
      this.ledger!.scheduled = on ? kept.map((n) => ({ id: prefix + n.id, at: n.at })) : [];
      await this.o.saveLedger(this.ledger!);
    }).catch((error) => console.warn('[notifications] sync failed', error));
  }

  /** Which of these a rule of the user's blocks, and which rule. */
  blocked(wanted: Note[], rules?: Rules): Promise<Map<string, string>> {
    return this.serial(async () => (await this.judge(wanted, rules)).blocked);
  }

  /** Takes the source's shown notifications whose id starts with `start` off the phone's list. */
  dismiss(source: Source, start: string): Promise<void> {
    return this.serial(async () => {
      if ((await this.phone.permission()) === 'unsupported') return;
      for (const id of await this.phone.presented()) if (id.startsWith(`${source}/${start}`)) await this.phone.dismiss(id);
    }).catch((error) => console.warn('[notifications] dismiss failed', error));
  }

  onTap(listener: (tap: Tap) => void): () => void {
    return this.phone.onTap((id, key) => {
      const slash = id.indexOf('/');
      if (id.slice(0, slash) !== 'wakes' || this.tapped.has(key)) return;
      this.tapped.add(key);
      listener({ source: 'wakes', id: id.slice(slash + 1) });
    });
  }

  private async judge(wanted: Note[], rules?: Rules) {
    const now = this.o.clock.now();
    this.ledger ??= (await this.o.loadLedger()) ?? { scheduled: [], shown: [] };
    const past = this.ledger.scheduled.filter((n) => n.at <= now);
    // While the app was open none appeared.
    const since = this.phone.activeSince();
    const appeared = past.filter((n) => since === null || n.at < since).map((n) => n.at);
    this.ledger = {
      scheduled: this.ledger.scheduled.filter((n) => n.at > now),
      shown: [...this.ledger.shown, ...appeared].filter((at) => now - at < KEEP_SHOWN_MS),
    };
    return applyRules(wanted.filter((n) => n.at > now), rules ?? (await this.o.settings()), this.ledger.shown);
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work);
    this.tail = run.catch(() => undefined);
    return run;
  }
}
