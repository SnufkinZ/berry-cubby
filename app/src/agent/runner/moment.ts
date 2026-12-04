/**
 * Layer 6, "this moment" (design_agent §4.4): a short block appended to
 * the new user item. It stays in history with its item, so earlier moment
 * blocks never break the prompt cache.
 */
import type { Withdrawn } from '../mind';

export interface MomentInput {
  now: number;
  /** IANA zone and locale for the local time line. */
  timeZone?: string;
  locale?: string;
  /** When she last said something, if ever. */
  lastHerAt?: number;
  context?: { room: string; page: string };
  /** A place that is not a room, in words. */
  place?: string;
  /** Where her body is, in words. */
  body?: string;
  /** Passive perceptions since the last turn, already rendered, oldest first. */
  since: string[];
  withdrawn?: Withdrawn[];
  /** Wakes that were skipped, and the self-started turns left today (§4.11). */
  wakes?: { skipped: string[]; left: number };
}

const MAX_SINCE = 20;

export function momentBlock(input: MomentInput): string {
  const lines: string[] = [];
  const when = new Intl.DateTimeFormat(input.locale ?? 'en', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
    ...(input.timeZone ? { timeZone: input.timeZone } : {}),
  }).format(new Date(input.now));
  lines.push(`Local time: ${when}.`);
  if (input.lastHerAt !== undefined) lines.push(`Since your last message: ${duration(input.now - input.lastHerAt)}.`);
  else lines.push('You have not said anything to them yet.');
  if (input.context?.room) {
    lines.push(`You are with them in room "${input.context.room}"${input.context.page ? `, page "${input.context.page}"` : ''}.`);
  } else if (input.place) {
    lines.push(`You are with them in ${input.place}.`);
  }
  if (input.body) lines.push(`Your body: ${input.body}.`);
  if (input.since.length) {
    const shown = input.since.slice(-MAX_SINCE);
    const older = input.since.length - shown.length;
    lines.push('Since you last spoke:' + (older ? ` (${older} earlier events not listed)` : ''));
    for (const line of shown) lines.push(`- ${line}`);
  }
  for (const line of input.wakes?.skipped ?? []) lines.push(line);
  if (input.wakes) lines.push(`Self-started turns left today: ${input.wakes.left}.`);
  for (const w of input.withdrawn ?? []) {
    lines.push(`Not sent, because they wrote first (they never saw it): "${w.text}"`);
  }
  return `[moment]\n${lines.join('\n')}`;
}

/** The user item's text: what they wrote, then the moment block. */
export function userItemText(text: string, moment: string): string {
  return `${text}\n\n${moment}`;
}

function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 1) return 'moments ago';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(hours / 24)} days`;
}
