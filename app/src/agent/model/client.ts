/**
 * Model profiles and the client stack (design_agent §4.12): a profile
 * names an adapter, a base URL and two models, `main` and `aux`. The key
 * is not part of the profile; it is resolved at call time from secure
 * storage (wired in W2).
 */
import type { Clock } from '../foundation/clock';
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
};

export interface ClientOptions {
  getKey: () => Promise<string | null>;
  transport: Transport;
  clock: Clock;
  /** When set, every call is recorded (replay.ts). */
  record?: RecordSink;
  onRetry?: RetryObserver;
}

/** adapter → retries → recording. Recording is outermost, so a record holds each call's final outcome. */
export function createModelClient(profile: ModelProfile, options: ClientOptions): ModelAdapter {
  const adapter = withRetries(baseAdapter(profile, options), options.clock, options.onRetry);
  return options.record ? recording(adapter, options.record) : adapter;
}

function baseAdapter(profile: ModelProfile, options: ClientOptions): ModelAdapter {
  switch (profile.adapter) {
    case 'openai-responses':
      return new OpenAIResponsesAdapter({ ...options, baseUrl: profile.baseUrl });
    default:
      // anthropic-messages, gemini and openai-chat arrive in W10 (plan_agent §4).
      throw new Error(`Adapter ${profile.adapter} is not built yet`);
  }
}
