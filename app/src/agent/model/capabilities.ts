/**
 * Capability records per model (design_agent §4.3.3). Model ids are
 * settings (§4.12), so records match by pattern; an unknown model gets its
 * adapter's conservative default.
 */
import type { AdapterKind, Capability } from './types';

interface Entry {
  match: RegExp;
  caps: Capability;
}

const openaiReasoning: Capability = {
  // gpt-6.2-sol has no `none`; `low` is its floor (§4.12).
  effort: ['low', 'medium', 'high'],
  reasoningReplay: true,
  strictTools: true,
  parallelFlag: true,
  imageInput: true,
  contextWindow: 272_000,
};

const table: Record<AdapterKind, { entries: Entry[]; fallback: Capability }> = {
  'openai-responses': {
    entries: [{ match: /^(gpt-6|gpt-5|o\d)/, caps: openaiReasoning }],
    // Unknown: send no reasoning parameters, so a non-reasoning model is not refused.
    fallback: { effort: null, reasoningReplay: false, strictTools: true, parallelFlag: true, imageInput: false, contextWindow: 128_000 },
  },
  'anthropic-messages': {
    entries: [],
    fallback: { effort: null, reasoningReplay: false, strictTools: false, parallelFlag: false, imageInput: false, contextWindow: 200_000 },
  },
  gemini: {
    entries: [],
    fallback: { effort: null, reasoningReplay: false, strictTools: false, parallelFlag: false, imageInput: false, contextWindow: 1_000_000 },
  },
  'openai-chat': {
    entries: [],
    fallback: { effort: null, reasoningReplay: false, strictTools: false, parallelFlag: false, imageInput: false, contextWindow: 128_000 },
  },
};

export function capabilityFor(kind: AdapterKind, model: string): Capability {
  const { entries, fallback } = table[kind];
  return entries.find((entry) => entry.match.test(model))?.caps ?? fallback;
}
