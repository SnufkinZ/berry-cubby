/**
 * The `Mind` interface the app talks to (design_agent §4.1). This agent is
 * one implementation; the closed mind will be another.
 */
import type { Json } from '../protocol';
import type { TypeName } from '../protocol/persistence';
import type { HistoryEntry } from '../history/types';
import type { MemoryAct } from './memory/acts';
import type { PictureRef } from './pictures/pictures';
import type { SentSticker, Sticker } from './stickers/book';
import type { BodyEvent } from '../shell/body';

export type Perception =
  // these start a turn (§5.2)
  | {
      kind: 'message';
      id: string;
      text: string;
      at: string;
      context: { room: string; page: string };
      /** What they sent with it, or alone. */
      pictures?: PictureRef[];
      /** A sticker from their library, alone. */
      sticker?: SentSticker;
      /** Her bubbles the user wrote over (§4.1). */
      withdrawn?: Withdrawn[];
    }
  | { kind: 'consent'; request: string; granted: boolean; at: string; outcome?: string }
  | { kind: 'wake'; wake: string; note: string; at: string }
  /** The first opening of a local day (§4.12). */
  | { kind: 'greeting'; id: string; at: string }
  // these never start a turn; they wait for the next one
  | { kind: 'app-opened'; at: string }
  /** The app moved to another window, and she with it (§4.13). */
  | { kind: 'called-over'; at: string }
  | { kind: 'body'; event: BodyEvent; at: string }
  | { kind: 'room-changed'; room: string; entry: HistoryEntry; at: string }
  | { kind: 'room-opened'; room: string; at: string }
  /** Her code failed in a room (engine §5.4). */
  | { kind: 'room-fault'; room: string; version: number; detail: string; at: string }
  | { kind: 'record-changed'; type: TypeName; id: string; by: 'user' | 'room'; at: string };

/** One thing she did or asks to do, as data; the shell words it in the UI language. */
export type Deed =
  | {
      kind: 'room'; room: string; version?: number; /** What works differently, in her words, when she changed the code. */ tells?: string;
      /** She built the room, or removed it; with its title, since the registry may not have it. */
      act?: 'build' | 'remove'; title?: string;
    }
  /** She rearranged the dock. */
  | { kind: 'dock'; rooms: string[] }
  | { kind: 'record'; op: 'create' | 'update' | 'delete'; type: TypeName; id: string; title: string; changes: { field: string; from?: Json; to?: Json }[] };

export type ItemState = 'open' | 'allowed' | 'declined' | 'undone' | 'expired';

/** Bubbles of one `say`, from index `from` on, that were never shown. */
export interface Withdrawn {
  message: string;
  from: number;
  text: string;
}

export type NoticeCode = 'no-key' | 'bad-key' | 'unreachable' | 'provider-busy' | 'rate-limited' | 'budget-reached' | 'helpline' | 'reply-failed';

export type TurnEndReason = 'done' | 'interrupted' | 'failed' | 'step-cap' | 'budget';

export type MindEvent =
  | { kind: 'turn-start'; turn: string }
  /** The model has her request, with these messages of the user's for the first time. */
  | { kind: 'read'; messages: string[] }
  /** The connection dropped; the request goes out again after `ms`. */
  | { kind: 'reconnecting'; ms: number }
  /** She is at work in this turn, not only talking. */
  | { kind: 'working' }
  /** What she says she is busy with, in her own words; empty: nothing. */
  | { kind: 'doing'; text: string }
  | { kind: 'say-delta'; message: string; text: string }
  | { kind: 'say'; message: string; text: string; turn: string }
  /** She sent a sticker, as a message of its own. */
  | { kind: 'sticker'; message: string; sticker: Sticker; turn: string }
  | { kind: 'act'; call: string; tool: string; summary: string; ok: boolean }
  /** She used her memory; shown in debug mode only. */
  | { kind: 'memory'; id: string; act: MemoryAct }
  | { kind: 'consent-request'; request: string; question: string; tool: string; about: Deed }
  | { kind: 'undo-offer'; notice: string; deed: Deed }
  /** An open consent or undo item changed. */
  | { kind: 'item-state'; id: string; state: ItemState; restore?: boolean }
  | { kind: 'model-reasoning'; text: string }
  /** `replyTo`: the user message a failure is about; `retry` is offered for it. */
  | { kind: 'notice'; level: 'info' | 'warning'; code: NoticeCode; replyTo?: string; helplines?: { region: string; lines: { name: string; contact: string }[] } }
  | { kind: 'turn-end'; turn: string; reason: TurnEndReason };

export type MindStatus = 'ready' | 'thinking' | 'needs-key' | 'offline' | 'demo';

export interface Mind {
  /** Queue a perception. Events for the turn it joins or starts are streamed to subscribers. */
  perceive(p: Perception): void;
  subscribe(listener: (e: MindEvent) => void): () => void;
  /** Abort the running turn at the next safe point (§5.3). */
  interrupt(): void;
  status(): MindStatus;
}

/** Splits her `say` into bubbles at blank lines (navigation §4.7). */
export function bubbles(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export const bubbleId = (message: string, index: number) => `${message}#${index}`;
