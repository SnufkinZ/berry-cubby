/**
 * Protocol v0 between the logic layer and the render layer
 * (docs/ui/design_renderer.md §4.2–4.3). Types only: both layers depend on
 * this module. Shared snapshot and patch transitions live in tree.ts.
 */

import type { Art } from '../blocks/types';
import type { LightSpec } from '../blocks/lightSpec';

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
  anchor?: 'start' | 'center' | 'end';
  from?: 'page' | 'chrome';
}

export interface RenderNode {
  id: NodeId;
  type: string;
  props: Record<string, PropValue>;
  /** Label or text content. */
  text?: Segment[];
  /** Event names that have a handler. */
  events?: string[];
  skin?: string;
  art?: string;
  artValue?: number;
  follow?: NodeId;
  depth?: 'far' | 'mid' | 'near';
  /** How its emitting blocks light the page (block world §5.9.5). */
  light?: LightSpec;
  cell?: Cell;
  /** In order; later siblings draw on top. */
  children?: NodeId[];
}

/** logic → render */
export type LogicMessage =
  | { type: 'art'; arts: Record<string, Art> }
  | {
      type: 'snapshot';
      protocol: 0;
      blocks?: true;
      rev: number;
      /** The root node of each open page instance. */
      roots: Record<PageInstanceId, NodeId>;
      nodes: RenderNode[];
      /** The latest input sequence handled per field, so unacknowledged text survives a resync. */
      acks?: Record<NodeId, number>;
    }
  | {
      type: 'patch';
      rev: number;
      upsert: RenderNode[];
      remove: NodeId[];
      /** Present when any instance's root changed: the full map. */
      roots?: Record<PageInstanceId, NodeId>;
      acks?: Record<NodeId, number>;
    }
  | { type: 'problem'; problem: Problem }
  /** A script asked to navigate; the shell decides (docs/ui/design_navigation.md §4.3–4.4). */
  | NavigateRequest;

/** Names a page instance within one room connection (`p1`, `p2`, …); chosen by the render side. */
export type PageInstanceId = string;

/** Page params: flat values meant for ids (design_navigation §4.1). */
export type Params = Record<string, string | number | boolean>;

/** Space covered by the shell, in whole blocks. */
export interface ChromeInsets {
  top: number;
  bottom: number;
}

export interface PageInstance {
  instance: PageInstanceId;
  page: string;
  params: Params;
  chrome?: ChromeInsets;
}

export interface NavigateRequest {
  type: 'navigate';
  /** The instance whose handler asked, or '' when the request came from outside a handler. */
  from: PageInstanceId;
  /** `music`: a call on the music socket, carried out after the turn commits (design_music §4.6). */
  action: 'push' | 'sheet' | 'back' | 'go' | 'music';
  page?: string;
  room?: string;
  params?: Params;
  music?: MusicCall;
}

export type MusicCall = { do: 'play'; name: string; loop?: boolean } | { do: 'stop' } | { do: 'show'; name: string };

export type TapValue = { x: number; y: number; sheet?: number; block?: string };
export type ScalarEventValue = string | number | boolean;
export type RoomEvent =
  | { type: 'event'; node: NodeId; event: string; value?: ScalarEventValue }
  | { type: 'event'; node: NodeId; event: 'tap'; value: TapValue };

export function validEventValue(event: string, value: unknown): boolean {
  if (typeof value !== 'object') return value === undefined || ['number', 'boolean', 'string'].includes(typeof value);
  if (event !== 'tap' || value === null || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  const integer = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
  return [null, Object.prototype].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).every(key => typeof key === 'string' && ['x', 'y', 'sheet', 'block'].includes(key)) &&
    Object.hasOwn(value, 'x') && integer(payload.x) && Object.hasOwn(value, 'y') && integer(payload.y) &&
    (!Object.hasOwn(value, 'sheet') || integer(payload.sheet)) &&
    (!Object.hasOwn(value, 'block') || typeof payload.block === 'string');
}

/** render → logic: only node ids, event names and data the user entered. */
export type RenderMessage =
  | RoomEvent
  | { type: 'input'; node: NodeId; value: string; seq: number }
  | { type: 'resync' }
  /** The full list of this room's open page instances; the first one after `open()` is answered by the first snapshot. */
  | { type: 'pages'; open: PageInstance[] };

export interface Problem {
  node?: NodeId;
  code: string;
  detail: string;
}

export interface LogicConnection {
  /** Platform-owned action available on a suspended room's placeholder. */
  retry?(): void;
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
