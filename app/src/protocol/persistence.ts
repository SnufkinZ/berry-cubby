import type { Json } from './index';

export const dataLimits = Object.freeze({
  records: 500, subscriptions: 32, writes: 100, persistedBytes: 64 * 1024,
  dataTurns: 8, changeLogBytes: 4 * 1024 * 1024,
});

export const historyLimits = Object.freeze({
  patchBytes: 256 * 1024, operations: 500, layouts: 50, layoutName: 80,
});

export interface StoredCheckpoint {
  state: Record<string, Json>;
  dates: (string | number)[][];
  random: number;
}

/**
 * The types a room's code uses, by the names it uses, with their permanent ids
 * (docs/design_data_layer.md §4.1.1). `of` holds a type id.
 */
export type RoomTypes = Record<string, { id: string; seq?: number;
  fields: Record<string, { id: string; kind: string; required?: true; choices?: string[]; of?: string; hidden?: true }> }>;
/** `pending`: the structure a change not yet committed would make; only its code trial passes it. */
export interface StorageRoom { id: string; hash: string; data?: DataManifest; types?: RoomTypes; pending?: RoomTypes }
export type TypeName = string;
export type Money = { minor: number; currency: string };
export type Value = string | boolean | number | Money | string[];
export type Fields = Record<string, Value>;
export type FieldPatch = Record<string, Fields[string] | null>;
export type Row = Fields & { id: string; type: TypeName; createdAt: string; updatedAt: string; owner: string };
export interface DataManifest { read: TypeName[]; write: TypeName[] }
export type Query = { type: TypeName; id?: string; where?: Record<string, unknown>; orderBy?: [string, 'asc' | 'desc'][]; limit?: number };
export type Subscription = { id: string; query: Query };
export type Results = Record<string, Row | { items: Row[]; total: number } | null>;
export type Write = { op: 'insert'; type: TypeName; id: string; fields: Fields }
  | { op: 'update'; type: TypeName; id: string; fields: FieldPatch } | { op: 'remove'; type: TypeName; id: string };
