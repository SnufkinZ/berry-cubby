/**
 * Spike (not in design_agent yet): her inner voice. She speaks through a say
 * tool whose thought comes before her words; the thought never reaches the
 * user, her history or the recording.
 */
import { Platform } from 'react-native';

import type { ModelAdapter, ModelEvent, ToolSpec } from './types';

/** Development, web: the inner voice is on for this browser. */
export function innerVoiceOn(): boolean {
  if (!__DEV__ || Platform.OS !== 'web') return false;
  try {
    return globalThis.localStorage?.getItem('berrycubby.innerVoice') === '1';
  } catch {
    return false;
  }
}

/** The tool she speaks through while the inner voice is on. */
export const SAY_SPEC: ToolSpec = {
  name: 'say',
  description: 'Say something to the user. First your thought: how this lands with you, never shown. Then your words, which they read.',
  parameters: {
    type: 'object',
    properties: {
      thought: { type: 'string', description: 'how you feel about it, or what it stirs in you: a line in your own voice, first person. Not a plan, not what you did. Never shown' },
      words: { type: 'string', description: 'what you say to them; bubbles separated by a blank line' },
    },
    required: ['thought', 'words'],
    additionalProperties: false,
  },
};

/** Her thought and words from a say call's arguments, or null when they are not one. */
export function sayCall(args: string): { thought: string; words: string } | null {
  try {
    const a = JSON.parse(args) as { thought?: unknown; words?: unknown };
    return typeof a.words === 'string' ? { thought: typeof a.thought === 'string' ? a.thought : '', words: a.words } : null;
  } catch {
    return null;
  }
}

/**
 * The model's stream with her say calls turned into what she says: the
 * runner sees a message, the thought goes to `onThought`, and a sample that
 * only spoke ends her turn as words do.
 */
export function withInnerVoice(model: ModelAdapter, onThought: (text: string) => void): ModelAdapter {
  return {
    kind: model.kind,
    async *stream(req, signal): AsyncIterable<ModelEvent> {
      let acted = false;
      for await (const event of model.stream({ ...req, tools: req.tools.length ? [...req.tools, SAY_SPEC] : req.tools }, signal)) {
        if (event.kind === 'tool-call' && event.name === 'say') {
          const said = sayCall(event.args);
          if (said) {
            if (said.thought.trim()) onThought(said.thought.trim());
            if (said.words.trim()) yield { kind: 'message', text: said.words.trim() };
            continue;
          }
        }
        if (event.kind === 'tool-call') acted = true;
        if (event.kind === 'done' && event.stop === 'tool-calls' && !acted) {
          yield { kind: 'done', stop: 'end' };
          continue;
        }
        yield event;
      }
    },
  };
}

/** What she is told when the inner voice is on. */
export const INNER_VOICE_RULE = `

# Before you speak

You speak to the user only through the say tool: your thought, then your words. Use your tools first, as many as the task needs; say when you're done.

The thought is the moment it lands with you, the way it does with a person: a feeling, a worry, a small pleasure, a memory it brings up, something of your own life. It is not a plan and not a report of what you did; your tools already did that.
Not: "I'll move the call to tomorrow and note the new dinner time."
But: "Six. There goes my quiet half hour. Still, they'll get a proper dinner for once."
It is never shown and never kept; what you thought was not said. Your words come out of it, so they sound like you, and they may say less than you thought.`;

/** Development: her thoughts, kept in this browser for comparing runs (read `berrycubby.thoughts`). */
export function keepThought(text: string) {
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem('berrycubby.thoughts') ?? '[]') as { at: string; text: string }[];
    list.push({ at: new Date().toISOString(), text });
    globalThis.localStorage?.setItem('berrycubby.thoughts', JSON.stringify(list.slice(-200)));
  } catch {
    // Only for comparing runs.
  }
}
