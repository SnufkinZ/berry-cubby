/**
 * The app's binding of the model layer: the streaming transport per
 * platform and the key from the key store. `expo/fetch` streams response
 * bodies on Android and iOS; on web the browser's fetch does.
 */
import { Platform } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';
import { systemClock } from './foundation/clock';
import { keyStore } from './keys';
import type { RetryObserver } from './model/retry';
import { createModelClient, OPENAI_PROFILE, type ModelProfile } from './model/client';
import { fetchTransport, type Transport } from './model/transport';
import type { ModelAdapter, ModelRequest } from './model/types';

export function appTransport(): Transport {
  const impl = Platform.OS === 'web' ? globalThis.fetch.bind(globalThis) : expoFetch;
  return fetchTransport(impl as never);
}

/**
 * With a function, every request reads the profile then, so a saved endpoint
 * that loads later, or a changed one, is used without a restart.
 */
export function appModelClient(profile: ModelProfile | (() => ModelProfile) = OPENAI_PROFILE, onRetry?: RetryObserver): ModelAdapter {
  if (typeof profile === 'function') {
    const now = profile;
    return {
      // Read per request too: the runner labels her reasoning with the adapter that made it (design_agent §4.3.4).
      get kind() {
        return now().adapter;
      },
      stream: (req: ModelRequest, signal: AbortSignal) => appModelClient(now(), onRetry).stream(req, signal),
    };
  }
  return createModelClient(profile, {
    getKey: () => profileKey(profile),
    transport: appTransport(),
    clock: systemClock,
    ...(onRetry && { onRetry }),
  });
}

/** The key a request sends: the saved one, or a stand-in for a local server that needs none. None for an address the user has not confirmed. */
export async function profileKey(profile: ModelProfile): Promise<string | null> {
  if (profile.unconfirmed) return null;
  return (await keyStore.get(profile.id)) ?? (profile.keyOptional ? 'local' : null);
}
