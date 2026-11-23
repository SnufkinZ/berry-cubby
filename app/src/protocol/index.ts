/**
 * Protocol v0 between the logic layer and the render layer
 * (docs/ui/design_renderer.md §4.2–4.3). Types only: both layers depend on
 * this module and neither depends on the other. Version 0 is provisional and
 * will be revised by the isolated engine's validation.
 */

export type NodeId = string;
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Values are formatted by the render layer, in the current language and region. */
export type Segment =
  | string
  | { kind: 'number'; value: number }
  | { kind: 'date'; value: string; style: 'day' | 'weekday-day' | 'time' }
  | { kind: 't'; key: string; vars?: Record<string, Segment> }
  | { kind: 'list'; items: Segment[][] };

export type PropValue = string | number | boolean | null | Segment[];

export interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RenderNode {
  id: NodeId;
  type: string;
  props: Record<string, PropValue>;
  /** Label or text content. */
  text?: Segment[];
  /** Event names that have a handler. */
  events?: string[];
  cell?: Cell;
  /** In order; later siblings draw on top. */
  children?: NodeId[];
}

/** logic → render */
export type LogicMessage =
  | {
      type: 'snapshot';
      protocol: 0;
      rev: number;
      root: NodeId;
      nodes: RenderNode[];
      /** The latest input sequence handled per field, so unacknowledged text survives a resync. */
      acks?: Record<NodeId, number>;
    }
  | {
      type: 'patch';
      rev: number;
      upsert: RenderNode[];
      remove: NodeId[];
      root?: NodeId;
      acks?: Record<NodeId, number>;
    }
  | { type: 'problem'; problem: Problem };

/** render → logic: only node ids, event names and data the user entered. */
export type RenderMessage =
  | { type: 'event'; node: NodeId; event: string; value?: string | number | boolean }
  | { type: 'input'; node: NodeId; value: string; seq: number }
  | { type: 'resync' };

export interface Problem {
  node?: NodeId;
  code: string;
  detail: string;
}

export interface LogicConnection {
  send(msg: RenderMessage): void;
  subscribe(listener: (msg: LogicMessage) => void): () => void;
  close(): void;
}

export interface RoomRef {
  id: string;
}

export interface LogicLayer {
  open(room: RoomRef, props?: Record<string, Json>): LogicConnection;
}

export type RoomKind = 'her' | 'service' | 'app';
