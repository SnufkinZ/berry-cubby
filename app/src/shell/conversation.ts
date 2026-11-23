/**
 * Interim conversation store (docs/ui/design_navigation.md §4.7): one
 * conversation shared by the floating dialog and Chat, kept in memory for the
 * session. She answers with a fixed placeholder line until the chat design
 * exists.
 */
import { useSyncExternalStore } from 'react';

export interface Message {
  id: string;
  from: 'user' | 'her';
  text: string;
  at: Date;
  /** Where the user was when they sent it, so she knows what they were looking at. */
  context?: { room: string; page: string };
}

export interface Conversation {
  messages: Message[];
  loadEarlier(): Promise<void>;
  send(text: string, context: { room: string; page: string }): void;
}

/** How long her placeholder answer takes. */
export const REPLY_DELAY_MS = 700;

export function createConversation(placeholderReply: () => string): Conversation & { subscribe(l: () => void): () => void } {
  let messages: Message[] = [];
  let n = 0;
  const listeners = new Set<() => void>();
  const add = (m: Omit<Message, 'id' | 'at'>) => {
    messages = [...messages, { ...m, id: `m${++n}`, at: new Date() }];
    listeners.forEach((l) => l());
  };
  return {
    get messages() {
      return messages;
    },
    async loadEarlier() {
      // Everything is in memory; there is nothing earlier to load yet.
    },
    send(text, context) {
      const trimmed = text.trim();
      if (!trimmed) return;
      add({ from: 'user', text: trimmed, context });
      setTimeout(() => add({ from: 'her', text: placeholderReply() }), REPLY_DELAY_MS);
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

export function useMessages(c: { messages: Message[]; subscribe(l: () => void): () => void }): Message[] {
  return useSyncExternalStore(c.subscribe, () => c.messages);
}
