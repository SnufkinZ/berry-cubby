/** The user's hard rules for notifications (design_notifications §3), as pure functions. */

export interface Note {
  id: string;
  at: number;
  title: string;
  body: string;
}

/** A daily range in local time, `HH:MM`. It may run past midnight. */
export interface QuietTime {
  from: string;
  to: string;
}

export interface Rules {
  quiet: QuietTime[];
  /** At most this many a day; null: no rule. */
  perDay: number | null;
  /** At least this many minutes apart; null: no rule. */
  gapMinutes: number | null;
}

/** iOS keeps the 64 soonest; we stay under it. */
export const QUEUE_SIZE = 60;

/** `9:05` or `09：05` as `09:05`; null if it is not a time. */
export function parseTime(text: string): string | null {
  const m = /^([01]?\d|2[0-3])[:：]([0-5]\d)$/.exec(text.trim());
  return m && `${m[1].padStart(2, '0')}:${m[2]}`;
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

function inside(q: QuietTime, at: number) {
  const d = new Date(at);
  const t = d.getHours() * 60 + d.getMinutes();
  const from = minutes(q.from), to = minutes(q.to);
  return from < to ? t >= from && t < to : t >= from || t < to;
}

/**
 * Which notes may show, and for the others which rule blocks them. When a
 * daily or spacing rule is full, the earliest notes stay. `shown` are the
 * times of the ones that already appeared.
 */
export function applyRules(notes: Note[], rules: Rules, shown: number[] = []): { kept: Note[]; blocked: Map<string, string> } {
  const kept: Note[] = [];
  const blocked = new Map<string, string>();
  const times = [...shown];
  for (const note of [...notes].sort((a, b) => a.at - b.at)) {
    const quiet = rules.quiet.find((q) => inside(q, note.at));
    const day = new Date(note.at).toDateString();
    const why =
      quiet ? `quiet time ${quiet.from}–${quiet.to}`
      : rules.perDay !== null && times.filter((t) => new Date(t).toDateString() === day).length >= rules.perDay ? `at most ${rules.perDay} a day`
      : rules.gapMinutes !== null && times.some((t) => Math.abs(t - note.at) < rules.gapMinutes! * 60_000) ? `at least ${rules.gapMinutes} minutes apart`
      : kept.length >= QUEUE_SIZE ? 'the phone keeps only the soonest ones'
      : null;
    if (why) {
      blocked.set(note.id, why);
      continue;
    }
    kept.push(note);
    times.push(note.at);
  }
  return { kept, blocked };
}
