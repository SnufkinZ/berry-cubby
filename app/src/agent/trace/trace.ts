/** The trace (design_agent §4.9): each turn of a session, from its log alone. */
import { deletedPictures, readHistory, withoutNote, type LogLine } from '../log/sessionLog';
import { redact } from '../model/redact';

export interface TraceSample {
  at: string;
  ms: number;
  model: string;
  effort: string;
  outcome: string;
  /** Estimated tokens per context layer. */
  layers: Record<string, number>;
  usage?: { input: number; cachedInput: number; output: number; reasoning: number };
}

export interface TraceTurn {
  turn: string;
  at: string;
  cause: string;
  /** Prompt parts the author had reworded, with their hashes. */
  edited?: Record<string, string>;
  reason?: string;
  ms?: number;
  samples: TraceSample[];
  tools: { name: string; args: string; ok?: boolean; output?: string; ms?: number }[];
  versions: { room: string; version: number }[];
  /** The model's own summary of its reasoning. */
  reasoning: string[];
}

export function traceOf(lines: LogLine[]): TraceTurn[] {
  const turns: TraceTurn[] = [];
  // The read filter: nothing of a deleted message is shown.
  const kept = new Set(readHistory(lines, { ignoreCompaction: true }));
  const gone = deletedPictures(lines);
  let open: TraceTurn | undefined;
  let usage: TraceSample['usage'];
  for (const line of lines) {
    if (line.t === 'turn-start') turns.push((open = { turn: line.turn, at: line.at, cause: line.cause, ...(line.edited && { edited: line.edited }), samples: [], tools: [], versions: [], reasoning: [] }));
    if (!open) continue;
    if (line.t === 'usage') usage = { input: line.input, cachedInput: line.cachedInput, output: line.output, reasoning: line.reasoning };
    else if (line.t === 'sample') {
      // A request's usage is written just before it.
      open.samples.push({ at: line.at, ms: line.ms, model: line.model, effort: line.effort, outcome: line.outcome, layers: line.layers, ...(usage && { usage }) });
      usage = undefined;
    } else if (line.t === 'item' && (line.item.type === 'tool-call' || kept.has(line.item))) {
      const { item } = line;
      if (item.type === 'tool-call') open.tools.push({ name: item.name, args: redact(withoutNote(item, gone).args) });
      else if (item.type === 'tool-output') {
        const call = open.tools.find((x) => x.output === undefined);
        if (call) Object.assign(call, { ok: item.ok, output: redact(item.output), ...(line.ms !== undefined && { ms: line.ms }) });
      } else if (item.type === 'reasoning' && item.summary) open.reasoning.push(redact(item.summary));
    } else if (line.t === 'undo' && line.deed.kind === 'room' && line.deed.version !== undefined) {
      open.versions.push({ room: line.deed.room, version: line.deed.version });
    } else if (line.t === 'turn-end' && line.turn === open.turn) {
      Object.assign(open, { reason: line.reason, ms: Date.parse(line.at) - Date.parse(open.at) });
    }
  }
  return turns;
}

/** Dollars per million tokens. */
export interface Price {
  input: number;
  cached: number;
  output: number;
}

/** Null when a model has no price. */
export function costOf(samples: TraceSample[], prices: Record<string, Price>): number | null {
  let sum = 0;
  for (const { model, usage } of samples) {
    if (!usage) continue;
    const p = prices[model];
    if (!p) return null;
    sum += ((usage.input - usage.cachedInput) * p.input + usage.cachedInput * p.cached + usage.output * p.output) / 1e6;
  }
  return sum;
}
