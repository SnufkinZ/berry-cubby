/** Debug mode in the interface (design_agent §4.9). */
import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { debugOn, loadDebug, subscribeDebug } from '../agent/debug';
import { isMemoryAct, useMessages, type Conversation, type Message } from './conversation';

export { turnOffDebug, turnOnDebug } from '../agent/debug';

export function useDebugMode(): boolean {
  useEffect(() => void loadDebug(), []);
  return useSyncExternalStore(subscribeDebug, debugOn, debugOn);
}

/** What the chat shows: her memory acts only in debug mode. */
export function useShownMessages(c: Pick<Conversation, 'messages' | 'subscribe'>): Message[] {
  const messages = useMessages(c);
  const debug = useDebugMode();
  return useMemo(() => (debug ? messages : messages.filter((m) => !isMemoryAct(m))), [messages, debug]);
}
