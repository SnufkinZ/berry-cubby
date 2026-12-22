/**
 * The conversation shared by the floating dialog and Chat
 * (docs/ui/design_navigation.md §4.7). Her mind drives it
 * (`createMindConversation`); a build without the agent uses the interim
 * placeholder store (`createConversation`).
 *
 * Her replies are paced: each `say` is split into bubbles that are
 * delivered one at a time while she shows as typing. A message sent
 * while bubbles wait withdraws them, and she answers again.
 */
import { useSyncExternalStore } from 'react';

import type { Deed, ItemState, Mind, MindEvent, MindStatus, NoticeCode, Withdrawn } from '../agent/mind';
import { bubbleId, bubbles } from '../agent/mind';
import { helplinesFor } from '../agent/crisis/helplines';
import { helplinePlace, type LoggedMessage } from '../agent/log/sessionLog';
import type { MemoryAct } from '../agent/memory/acts';
import type { PictureRef } from '../agent/pictures/pictures';
import type { SentSticker, Sticker } from '../agent/stickers/book';
import type { Pacing } from '../agent/prompts';
import { appClock } from '../time/appClock';

export type SystemItem =
  | { kind: 'notice'; level: 'info' | 'warning'; code: NoticeCode; retry?: string; /** A later turn got through. */ over?: boolean }
  | { kind: 'consent'; request: string; question: string; about: Deed; state: ItemState }
  | { kind: 'undo'; notice: string; deed: Deed; state: ItemState; restore?: boolean }
  | { kind: 'memory'; act: MemoryAct }
  | { kind: 'notifications'; state: 'open' | 'allowed' | 'declined' | 'blocked' }
  | { kind: 'helpline'; region: string; lines: { name: string; contact: string }[] };

/** What she is doing, as far as anyone can tell (navigation §4.7). */
export type Activity = 'none' | 'typing' | 'working' | 'reconnecting';

export type Message =
  | {
      id: string; from: 'user'; text: string; at: Date; context?: { room: string; page: string };
      /** `read`: her model has it. */
      state?: 'sent' | 'read';
      /** Why no answer came. Tapping the message's mark tries again. */
      failed?: NoticeCode;
      pictures?: PictureRef[];
      /** From their own library. */
      sticker?: SentSticker;
    }
  | { id: string; from: 'her'; text: string; at: Date; turn: string; sticker?: Sticker }
  | { id: string; from: 'system'; at: Date; replyTo?: string; item: SystemItem };

export interface Conversation {
  /** Oldest first. Only delivered bubbles; deleted messages are left out. */
  readonly messages: Message[];
  readonly activity: Activity;
  /** What she says she is busy with, in her words; may be empty. */
  readonly doing: string;
  readonly status: MindStatus;
  loadEarlier(): Promise<boolean>;
  /** `pictures` are kept already; with them the text may be empty. */
  send(text: string, context: { room: string; page: string }, pictures?: PictureRef[], sticker?: SentSticker): void;
  answer(request: string, granted: boolean): void;
  undo(notice: string): void;
  /** Answers the notifications item. */
  allowNotifications(yes: boolean): Promise<void>;
  retry(message: string): void;
  /** The user is typing: she waits. */
  composing(): void;
  /** The app was away for `ms`: what she had yet to send in that time is there, and an answer still to come needs no typing. */
  catchUp(ms: number): void;
  delete(ids: string[]): Promise<void>;
  subscribe(listener: () => void): () => void;
}

/** Failures shown on the message they are about. */
const ON_MESSAGE: NoticeCode[] = ['unreachable', 'provider-busy', 'rate-limited', 'reply-failed'];
/** Notices that offer Retry for the message they are about. */
const RETRYABLE: NoticeCode[] = ['bad-key', 'no-key'];
/** She holds her bubbles while the user typed this recently, but not for ever. */
const COMPOSING_MS = 2000;
const HOLD_MAX_MS = 15_000;

// ─── the interim store ────────────────────────────────────────────────────

/** How long her placeholder answer takes. */
export const REPLY_DELAY_MS = 700;

/** In memory for the session; she answers with a fixed placeholder line. */
export function createConversation(placeholderReply: () => string): Conversation {
  const store = new Store();
  let n = 0;
  return Object.assign(store.readers(), {
    loadEarlier: async () => false,
    send(text: string, context: { room: string; page: string }) {
      const trimmed = text.trim();
      if (!trimmed) return;
      store.add({ id: `m${++n}`, from: 'user', text: trimmed, at: appClock.date(), context });
      setTimeout(() => store.add({ id: `m${++n}`, from: 'her', text: placeholderReply(), at: appClock.date(), turn: 'placeholder' }), REPLY_DELAY_MS);
    },
    answer: () => {},
    undo: () => {},
    allowNotifications: async () => {},
    retry: () => {},
    composing: () => {},
    catchUp: () => {},
    delete: async (ids: string[]) => store.remove(ids),
  });
}

// ─── the mind-backed store ────────────────────────────────────────────────

/** What the binding needs from the agent beyond `Mind` (agent/runner/agentMind.ts). */
export interface MindBinding extends Mind {
  start(): Promise<void>;
  messages(): Promise<LoggedMessage[]>;
  earlier?(before: string): Promise<LoggedMessage[]>;
  retry(message: string): void;
  composing?(): void;
  deleteMessages(ids: string[]): Promise<void>;
  answer?(request: string, granted: boolean): Promise<void>;
  undo?(notice: string): Promise<void>;
}

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** How long a bubble "is being typed" (navigation §4.7). */
export function typingMs(text: string, pacing: Pacing): number {
  return Math.min(pacing.maxMs ?? 6000, Math.max(pacing.minMs ?? 600, (Array.from(text).length / pacing.charsPerSecond) * 1000));
}

interface Queued {
  id: string;
  message: string;
  index: number;
  text: string;
  turn: string;
  sticker?: Sticker;
}

/** As long as picking one takes. */
const STICKER_MS = 1200;

export function createMindConversation(options: {
  mind: MindBinding;
  pacing: () => Pacing;
  newId: () => string;
  now?: () => Date;
  timers?: Timers;
  /** Asking for notifications (design_notifications §3). */
  notifications?: { onOffer(listener: () => void): () => void; allow(yes: boolean): Promise<'allowed' | 'declined' | 'blocked'> };
}): Conversation & { dispose(): void } {
  const { mind, pacing, newId } = options;
  const now = options.now ?? appClock.date;
  const timers = options.timers ?? realTimers;
  const store = new Store();
  let queue: Queued[] = [];
  let timer: unknown = null;
  let turnRunning = false;
  /** Her model has the turn's request. */
  let reached = false;
  let working = false;
  let link: unknown = null;
  let lastKey = -Infinity;
  let heldFor = 0;
  let deliveredInRun = false;
  /** The user waits for an answer to something they sent. */
  let awaited = false;
  /** Time the user was away while she had yet to answer: her typing is taken off it, so they need not wait again. */
  let away = 0;

  const addCard = (m: Message & { from: 'system' }) => store.insert(m, helplinePlace(store.messages, m.replyTo));

  /** Consent and undo items come under what she says in their turn. */
  let held: Message[] = [];
  const release = () => {
    const items = held;
    held = [];
    items.forEach((m) => (m.from === 'system' && m.item.kind === 'helpline' ? addCard(m) : store.add(m)));
  };

  const sync = () => {
    if (held.length && !queue.length && !turnRunning) release();
    // What she types goes first: the words before the work.
    store.setActivity(
      queue.length ? 'typing' : !turnRunning ? 'none' : link !== null ? 'reconnecting' : working ? 'working' : reached ? 'typing' : 'none',
    );
    store.setStatus(mind.status());
  };

  const delayOf = (bubble: Queued) => (bubble.sticker ? STICKER_MS : typingMs(bubble.text, pacing())) + (deliveredInRun ? pacing().pauseMs : 0);
  const deliver = () => {
    const bubble = queue.shift();
    if (bubble) {
      deliveredInRun = true;
      heldFor = 0;
      store.add({ id: bubble.id, from: 'her', text: bubble.text, at: now(), turn: bubble.turn, ...(bubble.sticker && { sticker: bubble.sticker }) });
    }
    if (queue.length === 0) deliveredInRun = false;
  };
  const schedule = (delay = queue.length ? delayOf(queue[0]) : 0) => {
    if (timer !== null || queue.length === 0) return;
    timer = timers.set(() => {
      timer = null;
      if (now().getTime() - lastKey < COMPOSING_MS && heldFor < HOLD_MAX_MS) {
        heldFor += COMPOSING_MS;
        schedule(COMPOSING_MS);
        return;
      }
      deliver();
      sync();
      schedule();
    }, delay);
  };

  /** Delivers what she would have typed while the user was away. */
  const spend = () => {
    if (timer !== null || now().getTime() - lastKey < COMPOSING_MS) return;
    while (queue.length && away >= delayOf(queue[0])) {
      away -= delayOf(queue[0]);
      deliver();
    }
    if (queue.length) away = 0;
  };

  const linkUp = () => {
    if (link !== null) timers.clear(link);
    link = null;
  };
  const clearFailures = () => {
    if (store.messages.some((m) => m.from === 'user' && m.failed)) store.update((m) => (m.from === 'user' && m.failed ? { ...m, failed: undefined } : m));
  };

  const onEvent = (event: MindEvent) => {
    switch (event.kind) {
      case 'turn-start':
        turnRunning = true;
        reached = working = false;
        store.setDoing('');
        break;
      case 'turn-end':
        turnRunning = working = awaited = false;
        away = 0;
        linkUp();
        store.setDoing('');
        break;
      case 'read': {
        reached = true;
        linkUp();
        clearFailures();
        const ids = new Set(event.messages);
        if (ids.size) store.update((m) => (m.from === 'user' && ids.has(m.id) ? { ...m, state: 'read' } : m));
        break;
      }
      case 'reconnecting':
        linkUp();
        // Shown until the next try has had time to get through.
        link = timers.set(() => { link = null; sync(); }, event.ms + 3000);
        break;
      case 'working':
        working = true;
        break;
      case 'doing':
        working = true;
        store.setDoing(event.text);
        break;
      case 'say-delta':
        working = false;
        break;
      case 'say':
        bubbles(event.text).forEach((text, index) => {
          queue.push({ id: bubbleId(event.message, index), message: event.message, index, text, turn: event.turn });
        });
        spend();
        schedule();
        break;
      case 'sticker':
        queue.push({ id: bubbleId(event.message, 0), message: event.message, index: 0, text: '', turn: event.turn, sticker: event.sticker });
        spend();
        schedule();
        break;
      case 'consent-request':
        held.push({ id: event.request, from: 'system', at: now(), item: { kind: 'consent', request: event.request, question: event.question, about: event.about, state: 'open' } });
        break;
      case 'undo-offer':
        held.push({ id: event.notice, from: 'system', at: now(), item: { kind: 'undo', notice: event.notice, deed: event.deed, state: 'open' } });
        break;
      case 'memory':
        held.push({ id: event.id, from: 'system', at: now(), item: { kind: 'memory', act: event.act } });
        break;
      case 'item-state': {
        const { id, state, restore } = event;
        const next = (m: Message): Message =>
          m.id !== id || m.from !== 'system' ? m
          : m.item.kind === 'undo' ? { ...m, item: { ...m.item, state, restore } }
          : m.item.kind === 'consent' ? { ...m, item: { ...m.item, state } } : m;
        held = held.map(next);
        store.update(next);
        break;
      }
      case 'notice':
        if (event.code === 'helpline') {
          const card: Message = { id: `helpline:${event.replyTo}`, from: 'system', at: now(), replyTo: event.replyTo, item: { kind: 'helpline', region: event.helplines?.region ?? '', lines: event.helplines?.lines ?? [] } };
          // Under her bubbles that are still coming; a late one goes under its own message at once.
          if (turnRunning || queue.length) held.push(card);
          else addCard(card);
          break;
        }
        if (ON_MESSAGE.includes(event.code) && event.replyTo && store.has(event.replyTo)) {
          store.update((m) => (m.from === 'user' && m.id === event.replyTo ? { ...m, failed: event.code } : m));
          break;
        }
        store.add({
          id: newId(),
          from: 'system',
          at: now(),
          replyTo: event.replyTo,
          item: { kind: 'notice', level: event.level, code: event.code, ...(event.replyTo && RETRYABLE.includes(event.code) ? { retry: event.replyTo } : {}) },
        });
        break;
      default:
        break;
    }
    sync();
  };
  const unsubscribe = mind.subscribe(onEvent);
  const isOpenOffer = (m: Message) => m.from === 'system' && m.item.kind === 'notifications' && m.item.state === 'open';
  const offOffer = options.notifications?.onOffer(() => {
    if (held.some(isOpenOffer) || store.messages.some(isOpenOffer)) return;
    held.push({ id: newId(), from: 'system', at: now(), item: { kind: 'notifications', state: 'open' } });
    sync();
  });

  // Restore the current session after a restart (navigation §4.7, "Persistence").
  void mind.start().then(async () => {
    const restored = failuresOnMessages((await mind.messages()).map(fromLog));
    // A failure notice that is still the last word offers Retry again.
    const lastAt = restored.findLastIndex((m) => !isMemoryAct(m));
    const last = restored[lastAt];
    if (last?.from === 'system' && last.item.kind === 'notice' && !last.item.over && last.replyTo && RETRYABLE.includes(last.item.code)) {
      restored[lastAt] = { ...last, item: { ...last.item, retry: last.replyTo } };
    }
    store.prepend(restored.filter((m) => !store.has(m.id)));
    // The app closed before she answered; she does so now.
    if (last?.from === 'user' && !last.failed && !queue.length && store.messages.at(-1)?.id === last.id) away = Math.max(0, now().getTime() - last.at.getTime());
    sync();
  });

  /** Withdraws every queued bubble, grouped by the `say` it came from. */
  const withdraw = (): Withdrawn[] => {
    if (timer !== null) timers.clear(timer);
    timer = null;
    deliveredInRun = false;
    const out: Withdrawn[] = [];
    for (const bubble of queue) {
      const last = out.at(-1);
      if (last && last.message === bubble.message) last.text += `\n\n${bubble.text}`;
      else out.push({ message: bubble.message, from: bubble.index, text: bubble.sticker ? `[sticker: ${bubble.sticker.name}]` : bubble.text });
    }
    queue = [];
    return out;
  };

  let oldest: string | null = null;
  return Object.assign(store.readers(), {
    async loadEarlier() {
      if (!mind.earlier) return false;
      const before = oldest ?? store.messages[0]?.id ?? '';
      const earlier = failuresOnMessages((await mind.earlier(before)).map(fromLog), false);
      if (!earlier.length) return false;
      oldest = earlier[0].id;
      store.prepend(earlier.filter((m) => !store.has(m.id)));
      return true;
    },
    send(text: string, context: { room: string; page: string }, pictures: PictureRef[] = [], sticker?: SentSticker) {
      const trimmed = text.trim();
      if (!trimmed && !pictures.length && !sticker) return;
      const sent = { ...(pictures.length && { pictures }), ...(sticker && { sticker }) };
      const withdrawn = withdraw();
      release();
      awaited = true;
      away = 0;
      const id = newId();
      const at = now();
      store.add({ id, from: 'user', text: trimmed, at, context, state: 'sent', ...sent });
      sync();
      mind.perceive({ kind: 'message', id, text: trimmed, at: at.toISOString(), context, ...sent, ...(withdrawn.length ? { withdrawn } : {}) });
    },
    answer: (request: string, granted: boolean) => void mind.answer?.(request, granted),
    undo: (notice: string) => void mind.undo?.(notice),
    async allowNotifications(yes: boolean) {
      const state = await options.notifications?.allow(yes);
      if (state) store.update((m) => (isOpenOffer(m) ? ({ ...m, item: { kind: 'notifications', state } } as Message) : m));
    },
    retry(message: string) {
      awaited = true;
      away = 0;
      store.update((m) => (m.from === 'system' && m.item.kind === 'notice' && m.item.retry === message ? { ...m, item: { ...m.item, retry: undefined } } : m));
      store.update((m) => (m.from === 'user' && m.id === message ? { ...m, failed: undefined } : m));
      sync();
      mind.retry(message);
    },
    composing() {
      lastKey = now().getTime();
      mind.composing?.();
    },
    catchUp(ms: number) {
      if (!queue.length && !turnRunning && !awaited) return;
      if (timer !== null) timers.clear(timer);
      timer = null;
      away = ms;
      spend();
      sync();
      schedule();
    },
    async delete(ids: string[]) {
      store.remove(ids);
      await mind.deleteMessages(ids);
    },
    dispose() {
      unsubscribe();
      offOffer?.();
      if (timer !== null) timers.clear(timer);
      linkUp();
    },
  });
}

/** A failure belongs on its message while nothing came after it; one she got over is history. */
function failuresOnMessages(messages: Message[], open = true): Message[] {
  const failure = (m: Message) => (m.from === 'system' && m.item.kind === 'notice' && ON_MESSAGE.includes(m.item.code) && m.replyTo ? { code: m.item.code, of: m.replyTo, over: m.item.over } : null);
  const last = messages.findLast((m) => !isMemoryAct(m));
  const now = open && last ? failure(last) : null;
  const known = new Set(messages.map((m) => m.id));
  return messages.flatMap((m) => {
    const f = failure(m);
    if (f && known.has(f.of)) return [];
    return [now && !now.over && m.from === 'user' && m.id === now.of ? { ...m, failed: now.code } : m];
  });
}

function fromLog(m: LoggedMessage): Message {
  const at = new Date(m.at);
  if (m.from === 'user') return { id: m.id, from: 'user', text: m.text, at, context: m.context, state: m.read ? 'read' : 'sent', ...(m.pictures && { pictures: m.pictures.flatMap(({ id, w, h }) => (id ? [{ id, w, h }] : [])) }), ...(m.sticker && { sticker: m.sticker }) };
  if (m.from === 'her') return { id: m.id, from: 'her', text: m.text, at, turn: m.turn, ...(m.sticker && { sticker: m.sticker }) };
  if ('consent' in m) {
    const { request, question, about } = m.consent;
    return { id: m.id, from: 'system', at, item: { kind: 'consent', request, question, about, state: m.state } };
  }
  if ('undo' in m) return { id: m.id, from: 'system', at, item: { kind: 'undo', notice: m.undo.notice, deed: m.undo.deed, state: m.state, restore: m.restore } };
  if ('act' in m) return { id: m.id, from: 'system', at, item: { kind: 'memory', act: m.act } };
  if (m.code === 'helpline') return { id: `helpline:${m.replyTo}`, from: 'system', at, replyTo: m.replyTo, item: { kind: 'helpline', region: m.region ?? '', lines: helplinesFor(m.region) } };
  return {
    id: m.id,
    from: 'system',
    at,
    replyTo: m.replyTo,
    item: { kind: 'notice', level: m.code === 'no-key' ? 'info' : 'warning', code: m.code, ...(m.over && { over: true }) },
  };
}

// ─── shared state ─────────────────────────────────────────────────────────

class Store {
  messages: Message[] = [];
  activity: Activity = 'none';
  doing = '';
  status: MindStatus = 'ready';
  private readonly listeners = new Set<() => void>();

  readers() {
    // Getters read live state; extend this object with Object.assign, never a spread.
    const self = this;
    return {
      get messages() {
        return self.messages;
      },
      get activity() {
        return self.activity;
      },
      get doing() {
        return self.doing;
      },
      get status() {
        return self.status;
      },
      subscribe: (listener: () => void) => {
        self.listeners.add(listener);
        return () => {
          self.listeners.delete(listener);
        };
      },
    };
  }
  has(id: string) {
    return this.messages.some((m) => m.id === id);
  }
  add(message: Message) {
    this.messages = [...this.messages, message];
    this.changed();
  }
  insert(message: Message, at: number) {
    this.messages = [...this.messages.slice(0, at), message, ...this.messages.slice(at)];
    this.changed();
  }
  prepend(messages: Message[]) {
    if (!messages.length) return;
    this.messages = [...messages, ...this.messages];
    this.changed();
  }
  update(fn: (m: Message) => Message) {
    this.messages = this.messages.map(fn);
    this.changed();
  }
  remove(ids: string[]) {
    const gone = new Set(ids);
    this.messages = this.messages.filter((m) => !gone.has(m.id) && !(m.from === 'system' && m.replyTo && gone.has(m.replyTo)));
    this.changed();
  }
  setActivity(activity: Activity) {
    if (activity === this.activity) return;
    this.activity = activity;
    this.changed();
  }
  setDoing(doing: string) {
    if (doing === this.doing) return;
    this.doing = doing;
    this.changed();
  }
  setStatus(status: MindStatus) {
    if (status === this.status) return;
    this.status = status;
    this.changed();
  }
  private changed() {
    this.listeners.forEach((listener) => listener());
  }
}

export const isMemoryAct = (m: Message) => m.from === 'system' && m.item.kind === 'memory';

/** Every message; the chat shows them through `useShownMessages` (debugMode.ts). */
export function useMessages(c: Pick<Conversation, 'messages' | 'subscribe'>): Message[] {
  return useSyncExternalStore(c.subscribe, () => c.messages);
}

export function useActivity(c: Pick<Conversation, 'activity' | 'subscribe'>): Activity {
  return useSyncExternalStore(c.subscribe, () => c.activity);
}

export function useDoing(c: Pick<Conversation, 'doing' | 'subscribe'>): string {
  return useSyncExternalStore(c.subscribe, () => c.doing);
}
