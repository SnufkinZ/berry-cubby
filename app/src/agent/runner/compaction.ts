/**
 * Compaction (design_agent §5.4), Codex's local compaction: one request
 * summarizes the history; the replacement holds the user's recent messages
 * verbatim (up to 4k tokens) and one `summary` item, in her own voice.
 */
import type { Item, ModelAdapter, ModelRequest, Picture } from '../model/types';

export const COMPACTION_CAP_TOKENS = 60_000;
const RECENT_USER_TOKENS = 4_000;

export const COMPACTION_PROMPT = `Pause the conversation. Write a summary of everything above, for yourself, so you can carry on as if you remembered it all. Write in the first person, as yourself.

Cover:
- what we talked about, in order;
- what they said about themselves, their plans, their feelings and their requests, in their own words where it matters;
- what you did: room changes, records, notes;
- your promises and anything still open;
- the tone between you.

Never invent anything. Plain text, no headings.`;

export const SUMMARY_PREFIX = 'Earlier in this conversation, as I remember it:\n\n';

/** A rough token estimate: four characters per token, as Codex does. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function requestTokens(req: Pick<ModelRequest, 'layers' | 'history' | 'tools'>): number {
  const layers = Object.values(req.layers).join('');
  const history = req.history.map(itemText).join('');
  const pictures = req.history.reduce((sum, item) => sum + (item.type === 'tool-output' ? pictureTokens(item.picture) : item.type === 'message' ? (item.pictures ?? []).reduce((n, p) => n + pictureTokens(p), 0) : 0), 0);
  return estimateTokens(layers + history + JSON.stringify(req.tools)) + pictures;
}

/** One token for every 32 by 32 pixels, times 1.2; nothing once the picture is gone. */
function pictureTokens(p?: Picture): number {
  return p?.url ? Math.ceil(Math.ceil(p.w / 32) * Math.ceil(p.h / 32) * 1.2) : 0;
}

/** The lower of 70% of the context window and the cap (§5.4). */
export function compactionThreshold(contextWindow: number, cap = COMPACTION_CAP_TOKENS): number {
  return Math.min(Math.floor(contextWindow * 0.7), cap);
}

/** Asks the model for the summary; returns the replacement history. */
export async function compact(
  base: ModelRequest,
  client: ModelAdapter,
  meta: Item['meta'],
  signal: AbortSignal,
): Promise<Item[]> {
  const request: ModelRequest = {
    ...base,
    history: [
      ...base.history.filter((item) => item.type !== 'reasoning'),
      { type: 'message', role: 'user', text: COMPACTION_PROMPT, meta },
    ],
    tools: [],
    toolChoice: 'none',
    effort: 'low',
  };
  let summary = '';
  for await (const event of client.stream(request, signal)) {
    if (event.kind === 'message') summary += (summary ? '\n\n' : '') + event.text;
  }
  if (!summary.trim()) throw new Error('Compaction returned no summary');
  return replacement(base.history, summary.trim(), meta);
}

/** Recent user messages, newest first up to the budget, back in order; then the summary. */
export function replacement(history: Item[], summary: string, meta: Item['meta']): Item[] {
  const users = history.filter((item): item is Extract<Item, { type: 'message' }> => item.type === 'message' && item.role === 'user');
  const kept: Item[] = [];
  let budget = RECENT_USER_TOKENS;
  for (let i = users.length - 1; i >= 0; i--) {
    const cost = estimateTokens(users[i].text);
    if (cost > budget) break;
    budget -= cost;
    kept.unshift(users[i]);
  }
  return [...kept, { type: 'summary', text: SUMMARY_PREFIX + summary, meta }];
}

/**
 * The fallback when compaction fails: drop the oldest whole turns until
 * the estimate fits. Items of one turn go together, so a call is never
 * separated from its output.
 */
export function dropOldestTurns(history: Item[], fits: (history: Item[]) => boolean): Item[] {
  let rest = history;
  while (rest.length > 1 && !fits(rest)) {
    const turn = rest[0].meta.turn;
    const next = rest.findIndex((item) => item.meta.turn !== turn);
    rest = next < 0 ? rest.slice(-1) : rest.slice(next);
  }
  return rest;
}

function itemText(item: Item): string {
  switch (item.type) {
    case 'message':
    case 'summary':
      return item.text;
    case 'tool-call':
      return item.name + item.args;
    case 'tool-output':
      return item.output;
    case 'reasoning':
      return JSON.stringify(item.opaque ?? '');
  }
}
