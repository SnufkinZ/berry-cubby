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

const anthropicAdaptive: Capability = {
  effort: ['low', 'medium', 'high'],
  reasoningReplay: true,
  strictTools: true,
  parallelFlag: true,
  imageInput: true,
  contextWindow: 1_000_000,
};

const geminiThinking: Capability = {
  effort: ['low', 'high'],
  reasoningReplay: true,
  strictTools: false,
  parallelFlag: false,
  imageInput: true,
  contextWindow: 1_000_000,
};

// Many local chat templates take one system message only.
const chatDefault: Capability = { effort: null, reasoningReplay: false, strictTools: false, parallelFlag: false, imageInput: false, contextWindow: 128_000, singleSystem: true };

const table: Record<AdapterKind, { entries: Entry[]; fallback: Capability }> = {
  'openai-responses': {
    entries: [{ match: /^(gpt-6|gpt-5|o\d)/, caps: openaiReasoning }],
    // Unknown: send no reasoning parameters, so a non-reasoning model is not refused.
    fallback: { effort: null, reasoningReplay: false, strictTools: true, parallelFlag: true, imageInput: false, contextWindow: 128_000 },
  },
  'anthropic-messages': {
    // Models with adaptive thinking and `output_config.effort`; older ones get the fallback.
    entries: [{ match: /^claude-(fable|mythos|opus-5|sonnet-5|haiku-5|opus-4-[6-9]|sonnet-4-6)/, caps: anthropicAdaptive }],
    fallback: { effort: null, reasoningReplay: false, strictTools: false, parallelFlag: false, imageInput: false, contextWindow: 200_000 },
  },
  gemini: {
    // Gemini 3 requires its thought signatures back on function-call turns.
    entries: [
      { match: /^(models\/)?gemini-3[\w.-]*flash/, caps: { ...geminiThinking, effort: ['low', 'medium', 'high'] } },
      { match: /^(models\/)?gemini-3/, caps: geminiThinking },
      { match: /^(models\/)?gemini-2\.5/, caps: { ...geminiThinking, effort: ['low', 'medium', 'high'] } },
    ],
    fallback: { effort: null, reasoningReplay: false, strictTools: false, parallelFlag: false, imageInput: false, contextWindow: 1_000_000 },
  },
  'openai-chat': {
    // Their thinking models need `reasoning_content` back within a tool loop; sending it costs the others nothing.
    entries: [
      { match: /^deepseek-/, caps: { ...chatDefault, reasoningReplay: true } },
      { match: /^kimi-k2/, caps: { ...chatDefault, reasoningReplay: true, contextWindow: 256_000 } },
      { match: /^glm-(4\.[5-9]|[5-9])/, caps: { ...chatDefault, reasoningReplay: true } },
    ],
    fallback: chatDefault,
  },
};

/** Model names that say they see: qwen3-vl, glm-4.5v, a "vision" or "omni" model, and OpenAI's own over this API. */
const SEES = /(^|[-_./\d])(vl|vision|omni)([-_.:\d]|$)|glm-[\d.]+v|^(gpt-[4-9]|openai\/gpt-[4-9]|kimi-k2\.[5-9])/i;

export function capabilityFor(kind: AdapterKind, model: string): Capability {
  const { entries, fallback } = table[kind];
  const caps = entries.find((entry) => entry.match.test(model))?.caps ?? fallback;
  return kind === 'openai-chat' && SEES.test(model) ? { ...caps, imageInput: true } : caps;
}
