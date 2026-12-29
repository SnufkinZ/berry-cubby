import type { PatchFailure, RoomUi, StructuralPatch } from '../blocks/overlay';
import type { DataManifest } from '../protocol/persistence';
import type { Converted } from '../data/structures';

export interface RoomDocument extends RoomUi {
  blocks?: true;
  script: string;
  data?: DataManifest;
}
export type Actor = 'user' | 'her';
export type Kind = 'create' | 'change' | 'undo' | 'redo' | 'restore' | 'renew';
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
/** Her change that builds a room (design_agent §4.5): applied to an empty room, stored as version 1. */
export interface Build {
  room: string;
  patch: StructuralPatch;
  title: string;
  consent?: true;
  converted?: Record<string, Converted>;
  reason?: string;
  importance?: 'low' | 'normal' | 'high';
}
/** A room she built, as the registry and the rooms list see it. */
export interface HerRoom {
  room: string;
  title: string;
  icon?: string;
  /** When it was removed; absent for a room in use. */
  removed?: string;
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
/** The user puts an official room into the shape of the app's blueprint, with what was added to it. */
export interface Renew {
  request: string;
  room: string;
  base: number;
  blueprint: Init['blueprint'];
  /** The room as it will be (`renewed`). */
  document: RoomDocument;
}
/** The blueprint a room's head goes back to; `version` is the one that brought it. */
export interface Origin {
  version: number;
  hash: string;
  document: RoomDocument;
}
export type Result =
  | { ok: true; version: number }
  | { ok: false; reason: 'stale'; head: number }
  | { ok: false; reason: 'pinned'; nodes: string[] }
  | { ok: false; reason: 'apply'; op: number; failure: PatchFailure }
  | { ok: false; reason: 'needs-consent' | 'not-allowed' | 'nothing' | 'unknown-target' | 'duplicate' }
  /** A room id that is not one, or that a room has had; or more rooms of hers than allowed. */
  | { ok: false; reason: 'taken' | 'too-many' };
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
  /** Scores by name (design_music §4.2); absent in changes recorded before scores existed. */
  scores?: Delta;
  /** The script changed. */
  script?: true;
  /** Her room's title or icon changed. */
  room?: true;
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
