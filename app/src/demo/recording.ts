/**
 * Demo recordings (design_agent §4.10): per line of the script, each model
 * call's events with their times, and whether each tool output the call was
 * given succeeded. No requests, so no prompt; no reasoning, since a replay
 * never sends it back.
 */
import type { ModelEvent, ModelRequest } from '../agent/model/types';
import type { Pacing } from '../agent/prompts';
import type { DemoLanguage, ScriptLine } from './script';

export const DEMO_RECORDING_VERSION = 1;

/** Pace (design_agent §4.10). */
export const PACE = { maxWait: 150, charsPerSecond: 40, timeLapse: 3000 };

/** In the demo she types three times as fast, so a line does not drag. */
export function demoPacing(pacing: Pacing): Pacing {
  return { charsPerSecond: pacing.charsPerSecond * 3, pauseMs: 400, minMs: 300, maxMs: 2000 };
}

/** How long to wait before an event: as recorded, but never long. */
export function delayBefore(event: ModelEvent, gap: number): number {
  const most = event.kind === 'text-delta' ? (event.text.length / PACE.charsPerSecond) * 1000 : PACE.maxWait;
  return Math.max(0, Math.min(gap, most));
}

/** What started a turn: the user's line, a consent they allowed or declined, or anything else. */
export type TurnStart = 'user' | 'allowed' | 'declined' | 'other';

export interface DemoCall {
  /** A turn's first call says what started the turn; later calls in it say nothing. */
  start?: TurnStart;
  /** A follow-up the author wrote after the line: the app sends it by itself in a replay. */
  said?: string;
  /** The outcomes of the tool outputs this call was given, in order. */
  outputs: boolean[];
  /** Each event with its time in milliseconds from the call's start. */
  events: { t: number; event: ModelEvent }[];
}

export interface DemoRecording {
  v: typeof DEMO_RECORDING_VERSION;
  language: DemoLanguage;
  character: string;
  /** The local date the demo happens on, `YYYY-MM-DD`. */
  date: string;
  lines: (ScriptLine & { calls: DemoCall[] })[];
}

/** The outcomes of the tool outputs a request gives the model: those after its last round of calls. */
export function givenOutputs(req: Pick<ModelRequest, 'history'>): boolean[] {
  const out: boolean[] = [];
  let pastOutputs = false;
  for (let i = req.history.length - 1; i >= 0; i--) {
    const item = req.history[i];
    if (item.type === 'tool-output') {
      if (pastOutputs) break;
      out.unshift(item.ok);
    } else if (item.type === 'tool-call' || item.type === 'reasoning') pastOutputs = true;
    else break;
  }
  return out;
}

/** What a recording keeps of an event: everything but reasoning. */
export const kept = (event: ModelEvent) => event.kind !== 'reasoning';
