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
import type { ModelAdapter } from './model/types';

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
    return { kind: now().adapter, stream: (req, signal) => appModelClient(now(), onRetry).stream(req, signal) } as ModelAdapter;
  }
  return createModelClient(profile, {
    getKey: () => keyStore.get(profile.id),
    transport: appTransport(),
    clock: systemClock,
    ...(onRetry && { onRetry }),
  });
}
