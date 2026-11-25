import type { Json, LogicMessage, NavigateRequest, RenderMessage } from '../protocol';
import type { CompiledPage } from '../template/compile';
import type { Results, StorageRoom, StoredCheckpoint, Subscription, Write } from '../protocol/persistence';
export interface RoomPackage extends StorageRoom { format: 1; pages: CompiledPage[]; script: string; arts?: Record<string,string> }
export interface Checkpoint extends StoredCheckpoint {
  acks: Record<string, number>;
}
export type Turn = { idBase?: string; data?: Results } & (
  | { kind: 'load'; guest: string; pkg: RoomPackage; props: Record<string, Json>; checkpoint?: Checkpoint; now: string; seed: number; budgetMs: number }
  | { kind: 'message'; msg: RenderMessage; now: string; budgetMs: number; reconstructing?: boolean }
  | { kind: 'data'; now: string; budgetMs: number; data: Results });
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
