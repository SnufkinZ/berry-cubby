/**
 * The one place protocol messages meet the renderer
 * (docs/ui/design_renderer.md §3, §4.3). Applies snapshots and patches to the
 * node store, recovers from protocol errors with `resync`, sends the user's
 * taps and typing and the room's open page instances, and hands navigation
 * requests to the shell (docs/ui/design_navigation.md §4.4).
 */
import type { LogicConnection, RoomEvent, ScalarEventValue, TapValue, NavigateRequest, NodeId, PageInstance, Problem } from '../protocol/index.ts';
import type { NodeStore } from './store';

export interface RoomChannel {
  event(...args: [node: NodeId, event: string, value?: ScalarEventValue] | [node: NodeId, event: 'tap', value: TapValue]): void;
  input(node: NodeId, value: string): void;
}

export interface RoomConnection {
  channel: RoomChannel;
  /** Sends the full list of open page instances (the first call opens the room's description). */
  pages(open: PageInstance[]): void;
  disconnect(): void;
}

export function connectStore(
  conn: LogicConnection,
  store: NodeStore,
  report: (p: Problem) => void,
  onNavigate: (r: NavigateRequest) => void = (r) => report({ code: 'nav_refused', detail: `${r.action}: navigation is not available here` }),
): RoomConnection {
  let awaitingSnapshot = false;
  let seq = 0;

  const off = conn.subscribe((m) => {
    if (m.type === 'art') {
      store.receiveArt(m.arts);
      return;
    }
    if (m.type === 'problem') {
      report(m.problem);
      return;
    }
    if (m.type === 'navigate') {
      onNavigate(m);
      return;
    }
    if (m.type === 'snapshot') {
      const r = store.applySnapshot(m);
      if (r.ok) awaitingSnapshot = false;
      else {
        report({ code: 'protocol', detail: `snapshot rejected: ${r.reason}` });
        if (r.missingArt && !awaitingSnapshot) {
          awaitingSnapshot = true;
          conn.send({ type: 'resync' });
        }
      }
      return;
    }
    if (awaitingSnapshot) return; // patches sent before the requested snapshot are stale
    const r = store.applyPatch(m);
    if (!r.ok) {
      report({ code: 'protocol', detail: `patch rejected: ${r.reason}` });
      awaitingSnapshot = true;
      conn.send({ type: 'resync' });
    }
  });

  return {
    channel: {
      event(...args) {
        const [node, event, value] = args;
        if (typeof value === 'object') {
          // The public tuple keeps the event and its object payload correlated.
          conn.send({ type: 'event', node, event, value } as RoomEvent);
          return;
        }
        conn.send(value === undefined ? { type: 'event', node, event } : { type: 'event', node, event, value });
      },
      input(node, value) {
        seq += 1;
        store.localInput(node, value, seq);
        conn.send({ type: 'input', node, value, seq });
      },
    },
    pages(open) {
      conn.send({ type: 'pages', open });
    },
    disconnect: off,
  };
}
