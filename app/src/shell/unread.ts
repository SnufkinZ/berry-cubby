/** Whether she wrote something the user has not seen yet: the mark on Chat's dock entry (navigation §5.4). */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { DEMO } from '../profile/profile';
import type { Conversation } from './conversation';

const key = (character: string) => `berrycubby.seen.${character}`;

/** When the newest message the user saw was sent, per character; absent until it is read from storage. */
const seen = new Map<string, number>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));

function see(character: string, at: number) {
  if (at <= (seen.get(character) ?? -1)) return;
  seen.set(character, at);
  listeners.forEach((listener) => listener());
}

/** `visible`: the dialog or Chat shows the conversation now. */
export function useUnread(conversation: Pick<Conversation, 'messages' | 'subscribe'>, character: string, visible: boolean): boolean {
  const last = useSyncExternalStore(conversation.subscribe, () => conversation.messages.findLast((m) => m.from === 'her')?.at.getTime() ?? 0);
  const known = useSyncExternalStore(subscribe, () => seen.get(character));
  const [active, setActive] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setActive(state !== 'background'));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    void AsyncStorage.getItem(key(character)).catch(() => null).then((text) => see(character, Number(text) || 0));
  }, [character]);
  const looking = visible && active;
  useEffect(() => {
    if (DEMO || !looking || known === undefined || last <= known) return;
    see(character, last);
    void AsyncStorage.setItem(key(character), String(last)).catch(() => undefined);
  }, [looking, known, last, character]);
  return !DEMO && !looking && known !== undefined && last > known;
}
