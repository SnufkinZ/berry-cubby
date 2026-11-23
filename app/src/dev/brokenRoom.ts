/**
 * A hand-written logic layer that sends a deliberately broken render
 * description, for the gallery's containment demo (docs/ui/design_renderer.md
 * §7). It cannot be a .room file: the room compiler rejects these mistakes.
 */
import type { LogicConnection, LogicLayer, LogicMessage, RenderNode } from '../protocol/index.ts';

const nodes = (resyncs: number): RenderNode[] => [
  { id: 'root', type: 'stack', props: { gap: 's', padding: 'm' }, children: ['ok', 'unknown', 'badButton', 'badProgress', 'canvas', 'resync', 'count'] },
  { id: 'ok', type: 'text', props: {}, text: ['This text is fine.'] },
  { id: 'unknown', type: 'sparkle-box', props: {}, children: [] },
  { id: 'badButton', type: 'button', props: { tone: 'neon' }, text: ['Invalid tone: falls back to soft'] },
  { id: 'badProgress', type: 'progress', props: { value: 'lots', max: 4 } },
  { id: 'canvas', type: 'canvas', props: { rows: 8 }, children: ['outside'] },
  { id: 'outside', type: 'card', props: { color: 'berry', padding: 's' }, cell: { x: 40, y: 0, w: 20, h: 8 }, children: ['outsideText'] },
  { id: 'outsideText', type: 'text', props: { role: 'caption' }, text: ['x 40 + w 20: clamped'] },
  { id: 'resync', type: 'button', props: { tone: 'primary' }, events: ['click'], text: ['Send a patch with a wrong rev'] },
  { id: 'count', type: 'text', props: { role: 'caption', color: 'muted' }, text: ['Snapshots after resync: ', { kind: 'number', value: resyncs }] },
];

export const brokenLogic: LogicLayer = {
  open(): LogicConnection {
    const listeners = new Set<(m: LogicMessage) => void>();
    let rev = 0;
    let resyncs = 0;
    const emit = (m: LogicMessage) => queueMicrotask(() => listeners.forEach((l) => l(m)));
    emit({ type: 'snapshot', protocol: 0, rev, roots: { p1: 'root' }, nodes: nodes(resyncs) });
    return {
      subscribe(l) {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      send(msg) {
        if (msg.type === 'event' && msg.node === 'resync') {
          // Skips a revision: the renderer must reject it and ask for a snapshot.
          emit({ type: 'patch', rev: rev + 2, upsert: [], remove: [] });
        }
        if (msg.type === 'resync') {
          resyncs += 1;
          rev += 5;
          emit({ type: 'snapshot', protocol: 0, rev, roots: { p1: 'root' }, nodes: nodes(resyncs) });
        }
      },
      close() {
        listeners.clear();
      },
    };
  },
};
