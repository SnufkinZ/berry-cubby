/**
 * The app's binding of the model layer: the streaming transport per
 * platform and the key from the key store. `expo/fetch` streams response
 * bodies on Android and iOS; on web the browser's fetch does.
 */
import { AppState, Platform } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';
import { systemClock } from './foundation/clock';
import { keyStore } from './keys';
import type { RetryObserver } from './model/retry';
import { createModelClient, OPENAI_PROFILE, type ModelProfile } from './model/client';
import { fetchTransport, LOCAL_MS, type Transport } from './model/transport';
import type { ModelAdapter, ModelRequest } from './model/types';

/** While the app is away its connections die and its timers stand still. */
let backAt = -Infinity;
AppState.addEventListener('change', (state) => {
  if (state === 'active') backAt = systemClock.now();
});

/** `patienceMs`: how long the provider may be silent, when not the usual. */
export function appTransport(patienceMs?: number): Transport {
  const impl = Platform.OS === 'web' ? globalThis.fetch.bind(globalThis) : expoFetch;
  return fetchTransport(impl as never, patienceMs, patienceMs);
}

/** What the chat shows of the connection. */
export interface LinkObserver {
  /** The provider accepted a request: she has the message. */
  open?: () => void;
  retry?: RetryObserver;
}

const noticing = (transport: Transport, open: () => void): Transport => ({
  async post(...args) {
    const res = await transport.post(...args);
    if (res.status >= 200 && res.status < 300 && !args[3].aborted) open();
    return res;
  },
});

/**
 * With a function, every request reads the profile then, so a saved endpoint
 * that loads later, or a changed one, is used without a restart.
 */
export function appModelClient(profile: ModelProfile | (() => ModelProfile) = OPENAI_PROFILE, on: LinkObserver = {}): ModelAdapter {
  if (typeof profile === 'function') {
    const now = profile;
    return {
      // Read per request too: the runner labels her reasoning with the adapter that made it (design_agent §4.3.4).
      get kind() {
        return now().adapter;
      },
      stream: (req: ModelRequest, signal: AbortSignal) => appModelClient(now(), on).stream(req, signal),
    };
  }
  // The user's own computer may load the model first.
  const transport = appTransport(profile.keyOptional ? LOCAL_MS : undefined);
  return createModelClient(profile, {
    getKey: () => profileKey(profile),
    transport: on.open ? noticing(transport, on.open) : transport,
    clock: systemClock,
    backAt: () => backAt,
    ...(on.retry && { onRetry: on.retry }),
  });
}

/** The key a request sends: the saved one, or a stand-in for a local server that needs none. None for an address the user has not confirmed. */
export async function profileKey(profile: ModelProfile): Promise<string | null> {
  if (profile.unconfirmed) return null;
  return (await keyStore.get(profile.id)) ?? (profile.keyOptional ? 'local' : null);
}
