/** What she shows of herself in the chat while she works, or when she would rather not answer (navigation §4.7). */
import type { Tool } from '../runner/agentMind';

export const DOING_LIMIT = 40;

export const meTools: Tool[] = [
  {
    spec: {
      name: 'me.doing',
      description: `They see that you are at work, with these words beside you: yours, in their language, in your mood, at most ${DOING_LIMIT} characters. Call it before work that takes a while (building or changing a room, several steps), in the same reply in which you tell them you're on it, and again when you turn to something else. An empty text shows you working without a word.`,
      parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
    },
    async run(args) {
      const text = Array.from((args as { text: string }).text.replace(/\s+/g, ' ').trim()).slice(0, DOING_LIMIT).join('');
      return { ok: true, output: 'Shown.', doing: text };
    },
  },
  {
    spec: {
      name: 'me.quiet',
      description: "Leave what they wrote unanswered, when you don't feel like answering. They see that you read it, and nothing else. Never when they may be in trouble.",
      parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
    },
    run: async () => ({ ok: true, output: 'You said nothing.', silent: true }),
  },
];
