import type { Json, LogicMessage, NavigateRequest, RenderMessage } from '../protocol';
import type { CompiledPage } from '../template/compile';
export interface RoomPackage { format: 1; id: string; pages: CompiledPage[]; script: string; hash: string }
export interface Checkpoint {
  state: Record<string, Json>;
  dates: (string | number)[][];
  random: number;
  acks: Record<string, number>;
}
export type Turn =
  | { kind: 'load'; guest: string; pkg: RoomPackage; props: Record<string, Json>; checkpoint?: Checkpoint; now: string; seed: number; budgetMs: number }
  | { kind: 'message'; msg: RenderMessage; now: string; budgetMs: number; reconstructing?: boolean };
export type Failure = 'timeout' | 'memory' | 'stack' | 'error' | 'output';
export type Result =
  | { ok: true; out: LogicMessage[]; navigate: NavigateRequest[]; checkpoint: Checkpoint }
  | { ok: false; reason: Failure; detail: string };
export interface EngineCore {
  create(limits: { memoryBytes: number; stackBytes: number }): Promise<number>;
  run(id: number, turn: string): Promise<string>;
  destroy(id: number): void;
  onLoss?(listener: () => void): () => void;
}
