/** The canonical conversation as each non-OpenAI adapter sees it (canonical.ts). */
import { canonicalFor } from './canonical';

export const anthropic = canonicalFor(
  'anthropic-messages',
  'claude-opus-5-5',
  { type: 'thinking', thinking: 'Look first.', signature: 'sig-own' },
  { type: 'thinking', thinking: 'Elsewhere.', signature: 'sig-other' },
);

export const gemini = canonicalFor('gemini', 'gemini-3-pro', { thoughtSignature: 'sig-own' }, { thoughtSignature: 'sig-other' });

export const chat = canonicalFor('openai-chat', 'deepseek-reasoner', { reasoning_content: 'Look first.' }, { reasoning_content: 'Elsewhere.' });
