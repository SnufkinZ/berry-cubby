import type { Json, LogicMessage, NavigateRequest, RenderMessage } from '../protocol';
import type { CompiledPage } from '../template/compile';
import type { Results, StorageRoom, StoredCheckpoint, Subscription, Write } from '../protocol/persistence';
import type { SkyReading } from '../blocks/skyClock';
import type { Art } from '../blocks/types';
export interface RoomPackage extends StorageRoom {
  format: 1;
  pages: CompiledPage[];
  script: string;
  blocks?: true;
  arts?: Record<string, string>;
}
/** Installation data stays with the host; the guest package carries only hashes. */
export type RoomBlueprint = RoomPackage & { artObjects?: Record<string, Art> };
export interface Checkpoint extends StoredCheckpoint {
  acks: Record<string, number>;
}
/** The score this room started that plays, waits or is paused, or null (design_music §4.6). */
export type Turn = { idBase?: string; data?: Results; sky?: SkyReading; playing?: string | null } & (
  | { kind: 'load'; guest: string; pkg: RoomPackage; props: Record<string, Json>; checkpoint?: Checkpoint; now: string; seed: number; budgetMs: number }
  | { kind: 'message'; msg: RenderMessage; now: string; budgetMs: number; reconstructing?: boolean }
  | { kind: 'data'; now: string; budgetMs: number; data: Results }
  | { kind: 'sky'; now: string; budgetMs: number }
  | { kind: 'music'; now: string; budgetMs: number });
export type Failure = 'timeout' | 'memory' | 'stack' | 'error' | 'output' | 'data_limit';
export type Result =
  | { ok: true; out: LogicMessage[]; navigate: NavigateRequest[]; checkpoint: Checkpoint; subscriptions?: Subscription[]; writes?: Write[] }
  | { ok: false; reason: Failure; detail: string };
export interface EngineCore {
  create(limits: { memoryBytes: number; stackBytes: number }): Promise<number>;
  run(id: number, turn: string): Promise<string>;
  destroy(id: number): void;
  onLoss?(listener: () => void): () => void;
}
