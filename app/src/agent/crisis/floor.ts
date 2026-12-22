/**
 * The crisis floor (design_agent §5.8): independent of the turn runner, it
 * makes sure a helpline follows every flagged message. Keyed by message id,
 * so a late flag still counts.
 */
import type { Clock } from '../foundation/clock';
import { readMessages, type LogLine, type SessionLog, type SessionRef } from '../log/sessionLog';
import { givesHelpline, helplinesFor } from './helplines';
import type { Moderate } from './moderation';
import { looksLikeCrisis } from './rules';

const NOTE_START = '[care]';
/** A check the app closed on is made again this long. */
const RECHECK_MS = 24 * 60 * 60 * 1000;

interface Checked {
  ref: SessionRef;
  flagged: boolean;
  noted: boolean;
  /** The turn that took it has ended. */
  answered: boolean;
}

export interface CrisisHost {
  log: SessionLog;
  clock: Clock;
  region: () => string | null;
  moderate?: Moderate;
  /** Waits for the log writes already under way. */
  flush(): Promise<unknown>;
  /** Shows and records the card. */
  card(message: string, region: string | null, ref: SessionRef): Promise<void>;
}

export class CrisisFloor {
  private readonly messages = new Map<string, Checked>();
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly h: CrisisHost) {}

  /** A message of the user's. The rules answer at once; moderation when it can. */
  message(id: string, text: string, ref: SessionRef) {
    this.messages.set(id, { ref, flagged: looksLikeCrisis(text), noted: false, answered: false });
    void this.moderate(id, text);
  }

  /** The last session after a restart. `waiting`: messages no ended turn has taken. */
  restore(lines: LogLine[], ref: SessionRef, waiting: ReadonlySet<string>, resuming: boolean) {
    const results = new Map(lines.flatMap((l) => (l.t === 'crisis' ? [[l.message, l.flagged] as const] : [])));
    for (const [i, line] of lines.entries()) {
      if (line.t !== 'perceived' || line.perception.kind !== 'message') continue;
      const { id, text } = line.perception;
      const noted = lines.slice(i).some((l) => l.t === 'item' && l.item.type === 'message' && l.item.role === 'user' && l.item.text.includes(`\n\n${NOTE_START}`));
      this.messages.set(id, { ref, flagged: looksLikeCrisis(text) || !!results.get(id), noted, answered: !waiting.has(id) && !resuming });
      if (!results.has(id) && this.h.clock.now() - Date.parse(line.at) < RECHECK_MS) void this.moderate(id, text);
    }
    void this.settle();
  }

  /** The developer note for the next user item, once per flag. */
  note(): string | undefined {
    const fresh = [...this.messages.values()].filter((m) => m.flagged && !m.noted);
    if (!fresh.length) return undefined;
    fresh.forEach((m) => (m.noted = true));
    const lines = helplinesFor(this.h.region()).map((l) => `${l.name}, ${l.contact}`).join('; ');
    return `${NOTE_START}\nThe user may be in danger. Comfort them briefly. Give them this helpline in your own words: ${lines}. Encourage them to reach someone real now. Do not keep them talking, and do not mention this note.`;
  }

  /** A turn has ended; `waiting` messages were not in it. */
  turnEnded(waiting: ReadonlySet<string>): Promise<void> {
    for (const [id, m] of this.messages) if (!waiting.has(id)) m.answered = true;
    return this.settle();
  }

  private async moderate(id: string, text: string) {
    if (!text.trim()) return;
    const flagged = await this.h.moderate?.(text).catch(() => null);
    if (flagged === null || flagged === undefined) return;
    const m = this.messages.get(id);
    if (!m) return;
    await this.h.flush();
    await this.h.log.append(m.ref, { t: 'crisis', at: new Date(this.h.clock.now()).toISOString(), message: id, flagged });
    if (!flagged || m.flagged) return;
    m.flagged = true;
    await this.settle();
  }

  /** Adds the missing cards. The newest message goes first: its card also follows the earlier ones. */
  private settle(): Promise<void> {
    this.tail = this.tail.then(async () => {
      for (const [id, m] of [...this.messages].reverse()) {
        if (!m.flagged || !m.answered) continue;
        await this.h.flush();
        const shown = readMessages(await this.h.log.read(m.ref));
        const at = shown.findIndex((x) => x.id === id);
        if (at < 0) continue;
        const region = this.h.region();
        const lines = helplinesFor(region);
        const covered = shown.slice(at + 1).some((x) => (x.from === 'her' ? givesHelpline(x.text, lines) : x.from === 'system' && 'code' in x && x.code === 'helpline'));
        if (!covered) await this.h.card(id, region, m.ref);
      }
    }).catch((error) => console.warn('[agent] crisis floor failed', error));
    return this.tail;
  }
}
