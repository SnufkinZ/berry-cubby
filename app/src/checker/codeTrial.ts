/** Runs changed code in scratch copies before it is committed (docs/design_her_view.md §4.4, code trial). */
import type { TrialAct, TrialInstance, TrialResult } from '../engine/host/layer';
import type { RoomPackage } from '../engine/types';
import { packageFromDocument } from '../history/packages';
import type { RoomDocument } from '../history/types';
import type { RoomTypes } from '../protocol/persistence';
import type { NodeId, Params, RenderNode } from '../protocol';
import type { SkyReading } from '../blocks/skyClock';
import type { Finding } from './findings';

export const MAX_CONTROLS = 40;

type Expand = (r: { pkg: RoomPackage; instance: TrialInstance; sky?: SkyReading; acts?: readonly TrialAct[] }) => Promise<TrialResult>;
type Where = (r: { room: string; page: string; params: Params; document: RoomDocument }) => Promise<{ instance: TrialInstance; sky?: SkyReading }>;

/** What one tap, change or input on a node sends. */
export function actOn(n: RenderNode, text = 'Test'): TrialAct | null {
  if (n.props.disabled === true || n.props.hidden === true) return null;
  const events = n.events ?? [];
  if (events.includes('click')) return { type: 'event', node: n.id, event: 'click' };
  if (events.includes('tap')) return { type: 'event', node: n.id, event: 'tap', value: { x: 0, y: 0 } };
  if (events.includes('change')) return { type: 'event', node: n.id, event: 'change', value: n.props.checked !== true };
  if (events.includes('input')) return { type: 'input', node: n.id, value: text, seq: 1 };
  if (events.includes('submit')) return { type: 'event', node: n.id, event: 'submit', value: text };
  return null;
}
/** `trial/b#7` is a copy of `b`. */
const plain = (id: NodeId) => id.slice(id.indexOf('/') + 1);
const source = (id: NodeId) => plain(id).split('#')[0];

const detail = (r: Extract<TrialResult, { ok: false }>) => `${r.reason}: ${r.detail}`;

export function createCodeTrial(expand: Expand, where: Where) {
  return async (r: { room: string; before: RoomDocument; document: RoomDocument; params(page: string): Params; pending?: RoomTypes }): Promise<Finding[]> => {
    const findings: Finding[] = [];
    const pkg = { ...packageFromDocument(r.room, r.document), ...(r.pending && { pending: r.pending }) };
    const old = packageFromDocument(r.room, r.before);
    const acts: { page: string; at: Awaited<ReturnType<Where>>; act: TrialAct; copy: boolean }[] = [];
    for (const { name: page } of r.document.pages) {
      const at = await where({ room: r.room, page, params: r.params(page), document: r.document });
      const opened = await expand({ pkg, ...at });
      if (!opened.ok) {
        findings.push({ layer: 3, code: 'code-failed', severity: 'error', page, message: `page ${page} does not open with this code: ${detail(opened)}.` });
        continue;
      }
      const seen = new Set<string>();
      for (const n of opened.nodes.values()) {
        const act = actOn(n);
        if (!act) continue;
        acts.push({ page, at, act, copy: seen.has(source(n.id)) });
        seen.add(source(n.id));
      }
    }
    if (findings.length) return findings;
    const ordered = [...acts.filter(a => !a.copy), ...acts.filter(a => a.copy)];
    for (const { page, at, act } of ordered.slice(0, MAX_CONTROLS)) {
      const tried = await expand({ pkg, ...at, acts: [act] });
      if (tried.ok) continue;
      const inOld = r.before.pages.some(p => p.name === page) ? await expand({ pkg: old, ...at, acts: [act] }) : undefined;
      const already = !!inOld && !inOld.ok;
      findings.push({ layer: 3, code: 'control-failed', severity: already ? 'warning' : 'error', page, node: plain(act.node),
        message: `trying it (${act.type === 'input' ? 'input' : act.event}) fails${already ? ', as it did before' : ''}: ${detail(tried)}.` });
    }
    const left = ordered.length - MAX_CONTROLS;
    if (left > 0) findings.push({ layer: 3, code: 'untried', severity: 'warning', message: `${left} controls were not tried.` });
    return findings;
  };
}
