import type { PatchFailure, RoomUi, StructuralPatch } from '../blocks/overlay';
import type { DataManifest } from '../protocol/persistence';
import type { Converted } from '../data/structures';

export interface RoomDocument extends RoomUi {
  blocks?: true;
  script: string;
  data?: DataManifest;
}
export type Actor = 'user' | 'her';
export type Kind = 'create' | 'change' | 'undo' | 'redo' | 'restore';
export type Size = 'small' | 'major';
export interface Init {
  room: string;
  blueprint: { id: string; hash: string; document: RoomDocument };
  pinnable: boolean;
}
interface Edit {
  room: string;
  actor: Actor;
  base: number;
  size: Size;
  consent?: true;
}
export interface Change extends Edit {
  patch: StructuralPatch;
  /** What her convert functions made of the records, by type id (data layer §4.1.1). */
  converted?: Record<string, Converted>;
  reason?: string;
  importance?: 'low' | 'normal' | 'high';
}
export interface Step extends Edit {
  request: string;
  expect: number;
}
export interface Restore {
  request: string;
  room: string;
  to: { version: number } | { layout: string } | { code: number };
}
export type Result =
  | { ok: true; version: number }
  | { ok: false; reason: 'stale'; head: number }
  | { ok: false; reason: 'pinned'; nodes: string[] }
  | { ok: false; reason: 'apply'; op: number; failure: PatchFailure }
  | { ok: false; reason: 'needs-consent' | 'not-allowed' | 'nothing' | 'unknown-target' | 'duplicate' };
export interface Delta {
  added: string[];
  removed: string[];
  changed: string[];
}
export interface Differences {
  /** Additional plausible move targets for stale edits when history broke a tie. */
  ambiguousMoves?: string[];
  nodes: Delta;
  arts: Delta;
  /** The script changed. */
  script?: true;
}
export interface HistoryEntry {
  version: number;
  time: string;
  actor: Actor | 'system';
  kind: Kind;
  reason?: string;
  source?: number | string;
  changes: Delta;
  /** The script changed. */
  script?: true;
  affectsHers: boolean;
}
export interface Attribution {
  version: number;
  actor: Actor;
  time: string;
  reason?: string;
}
export interface Provenance {
  created: 'blueprint' | Attribution;
  lastChanged?: Attribution;
}
export interface Layout {
  id: string;
  name: string;
  time: string;
  version: number;
}
