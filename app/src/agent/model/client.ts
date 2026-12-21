/**
 * Model profiles and the client stack (design_agent §4.12): a profile
 * names an adapter, a base URL and two models, `main` and `aux`. The key
 * is not part of the profile; it is resolved at call time from secure
 * storage (wired in W2).
 */
import type { Clock } from '../foundation/clock';
import { ANTHROPIC_BASE_URL, AnthropicMessagesAdapter } from './anthropicMessages';
import { GEMINI_BASE_URL, GeminiAdapter } from './gemini';
import { OpenAIChatAdapter } from './openaiChat';
import { OPENAI_BASE_URL, OpenAIResponsesAdapter } from './openaiResponses';
import { recording, type RecordSink } from './replay';
import { withRetries, type RetryObserver } from './retry';
import type { Transport } from './transport';
import type { AdapterKind, ModelAdapter } from './types';

export interface ModelProfile {
  id: string;
  adapter: AdapterKind;
  baseUrl: string;
  main: string;
  aux: string;
  /** Tested live (design_agent §4.3.2); the settings label the others unverified. */
  verified: boolean;
  /** The provider offers OpenAI's moderation endpoint (design_agent §5.8). */
  moderation: boolean;
  /** A local server may need no key; one is sent only when saved. */
  /** Its address came from a restored file and the user has not said yes to it: nothing is sent there (§5.7). */
  unconfirmed?: true;
  keyOptional?: boolean;
}

export type ModelPurpose = 'chat' | 'greeting' | 'compaction' | 'memory-phase-1' | 'memory-phase-2';

/** Which of the profile's two models a purpose uses (design_agent §4.12). */
export function modelFor(profile: ModelProfile, purpose: ModelPurpose): string {
  return purpose === 'chat' || purpose === 'memory-phase-2' ? profile.main : profile.aux;
}

/** The shipped, verified profile. Model ids are settings, so these are only defaults. */
export const OPENAI_PROFILE: ModelProfile = {
  id: 'openai',
  adapter: 'openai-responses',
  baseUrl: OPENAI_BASE_URL,
  main: 'gpt-6.2-sol',
  aux: 'gpt-6.1-terra',
  verified: true,
  moderation: true,
};

const template = (id: string, adapter: AdapterKind, baseUrl: string, main = '', aux = ''): ModelProfile => ({
  id, adapter, baseUrl, main, aux, verified: false, moderation: false,
});

/**
 * Unverified profile templates (design_agent §4.3.2, §4.12): fixture-tested
 * only, and labeled so in settings. Each keeps its own key, models and base
 * URL. The user fills in the key, the model ids where none are given, and
 * the base URL where none is.
 */
export const PROFILE_TEMPLATES: ModelProfile[] = [
  // Azure OpenAI speaks the same Responses API; its endpoint and deployment names are the user's.
  template('azure', 'openai-responses', ''),
  template('anthropic', 'anthropic-messages', ANTHROPIC_BASE_URL, 'claude-opus-5-5', 'claude-haiku-5-5'),
  template('gemini', 'gemini', GEMINI_BASE_URL),
  template('deepseek', 'openai-chat', 'https://api.deepseek.com/v1'),
  template('kimi', 'openai-chat', 'https://api.moonshot.cn/v1'),
  template('qwen', 'openai-chat', 'https://dashscope.aliyuncs.com/compatible-mode/v1'),
  template('glm', 'openai-chat', 'https://open.bigmodel.cn/api/paas/v4'),
  template('openrouter', 'openai-chat', 'https://openrouter.ai/api/v1'),
  { ...template('local', 'openai-chat', ''), keyOptional: true },
  template('custom', 'openai-chat', ''),
];

/** Every profile the settings offer, the verified one first. */
export const PROFILES: ModelProfile[] = [OPENAI_PROFILE, ...PROFILE_TEMPLATES];

export interface ClientOptions {
  getKey: () => Promise<string | null>;
  transport: Transport;
  clock: Clock;
  /** When set, every call is recorded (replay.ts). */
  record?: RecordSink;
  onRetry?: RetryObserver;
  /** When the app last came to the front (retry.ts). */
  backAt?: () => number;
}

/** adapter → retries → recording. Recording is outermost, so a record holds each call's final outcome. */
export function createModelClient(profile: ModelProfile, options: ClientOptions): ModelAdapter {
  let heard = -Infinity;
  const transport = listening(options.transport, () => (heard = options.clock.now()));
  const adapter = withRetries(baseAdapter(profile, { ...options, transport }), options.clock, options.onRetry, { heardAt: () => heard, backAt: options.backAt });
  return options.record ? recording(adapter, options.record) : adapter;
}

/** Tells of every word of a provider that accepted the request; accepting it is not one. */
function listening(transport: Transport, heard: () => void): Transport {
  return {
    async post(...args) {
      const res = await transport.post(...args);
      if (res.status < 200 || res.status >= 300) return res;
      const body = res.body;
      return {
        ...res,
        body: (async function* () {
          for await (const chunk of body) {
            heard();
            yield chunk;
          }
        })(),
      };
    },
  };
}

function baseAdapter(profile: ModelProfile, options: ClientOptions): ModelAdapter {
  switch (profile.adapter) {
    case 'openai-responses':
      return new OpenAIResponsesAdapter({ ...options, baseUrl: profile.baseUrl });
    case 'anthropic-messages':
      return new AnthropicMessagesAdapter({ ...options, baseUrl: profile.baseUrl });
    case 'gemini':
      return new GeminiAdapter({ ...options, baseUrl: profile.baseUrl });
    case 'openai-chat':
      return new OpenAIChatAdapter({ ...options, baseUrl: profile.baseUrl });
  }
}
