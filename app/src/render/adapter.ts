/**
 * The one place protocol messages meet the renderer
 * (docs/ui/design_renderer.md §3, §4.3). Applies snapshots and patches to the
 * node store, recovers from protocol errors with `resync`, and sends the
 * user's taps and typing.
 */
import type { LogicConnection, NodeId, Problem } from '../protocol/index.ts';
import type { NodeStore } from './store';

export interface RoomChannel {
  event(node: NodeId, event: string, value?: string | number | boolean): void;
  input(node: NodeId, value: string): void;
}

export function connectStore(
  conn: LogicConnection,
  store: NodeStore,
  report: (p: Problem) => void,
): { channel: RoomChannel; disconnect: () => void } {
  let awaitingSnapshot = false;
  let seq = 0;

  const off = conn.subscribe((m) => {
    if (m.type === 'problem') {
      report(m.problem);
      return;
    }
    if (m.type === 'snapshot') {
      const r = store.applySnapshot(m);
      if (r.ok) awaitingSnapshot = false;
      else report({ code: 'protocol', detail: `snapshot rejected: ${r.reason}` });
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
      event(node, event, value) {
        conn.send(value === undefined ? { type: 'event', node, event } : { type: 'event', node, event, value });
      },
      input(node, value) {
        seq += 1;
        store.localInput(node, value, seq);
        conn.send({ type: 'input', node, value, seq });
      },
    },
    disconnect: off,
  };
}
