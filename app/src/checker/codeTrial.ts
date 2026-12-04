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

/** What a trial found, and the params each page was opened with, for the layout check. */
export interface Tried { findings: Finding[]; params: Record<string, Params> }

export function createCodeTrial(expand: Expand, where: Where) {
  return async (r: { room: string; before: RoomDocument; document: RoomDocument; params(page: string): Params; pending?: RoomTypes }): Promise<Tried> => {
    const findings: Finding[] = [];
    const pkg = { ...packageFromDocument(r.room, r.document), ...(r.pending && { pending: r.pending }) };
    const old = packageFromDocument(r.room, r.before);
    const names = r.document.pages.map(p => p.name);
    const opened = new Map<string, Params>();
    const unknown = new Set<string>();
    // The room's own navigation decides what opens next, with which params (her_view §4.4).
    const queue: { page: string; params: Params }[] = names.length ? [{ page: names[0], params: r.params(names[0]) }] : [];
    const copies: { page: string; at: Awaited<ReturnType<Where>>; act: TrialAct }[] = [];
    let tried = 0, left = 0;
    const follow = (result: Extract<TrialResult, { ok: true }>, page: string) => {
      for (const req of result.navigate) {
        if ((req.action !== 'push' && req.action !== 'sheet') || req.page === undefined) continue;
        if (!names.includes(req.page)) {
          if (!unknown.has(req.page)) findings.push({ layer: 3, code: 'unknown-page', severity: 'warning', page,
            message: `a control here opens page "${req.page}", which the room does not have. Pages: ${names.join(', ')}.` });
          unknown.add(req.page);
        } else if (!opened.has(req.page) && !queue.some(q => q.page === req.page)) queue.push({ page: req.page, params: req.params ?? {} });
      }
    };
    const attempt = async (page: string, at: Awaited<ReturnType<Where>>, act: TrialAct) => {
      if (tried >= MAX_CONTROLS) { left++; return; }
      tried++;
      const result = await expand({ pkg, ...at, acts: [act] });
      if (result.ok) return follow(result, page);
      const inOld = r.before.pages.some(p => p.name === page) ? await expand({ pkg: old, ...at, acts: [act] }) : undefined;
      const already = !!inOld && !inOld.ok;
      findings.push({ layer: 3, code: 'control-failed', severity: already ? 'warning' : 'error', page, node: plain(act.node),
        message: `trying it (${act.type === 'input' ? 'input' : act.event}) fails${already ? ', as it did before' : ''}: ${detail(result)}.` });
    };
    const open = async (page: string, params: Params) => {
      opened.set(page, params);
      const at = await where({ room: r.room, page, params, document: r.document });
      const shown = await expand({ pkg, ...at });
      if (!shown.ok) {
        findings.push({ layer: 3, code: 'code-failed', severity: 'error', page, message: `page ${page} does not open with this code: ${detail(shown)}.` });
        return;
      }
      const seen = new Set<string>();
      const first: TrialAct[] = [];
      for (const n of shown.nodes.values()) {
        const act = actOn(n);
        if (!act) continue;
        if (seen.has(source(n.id))) copies.push({ page, at, act });
        else first.push(act);
        seen.add(source(n.id));
      }
      for (const act of first) await attempt(page, at, act);
    };
    for (let next = queue.shift(); next; next = queue.shift()) await open(next.page, next.params);
    if (findings.some(f => f.code === 'code-failed')) return { findings, params: Object.fromEntries(opened) };
    for (const page of names.slice(1)) {
      if (opened.has(page)) continue;
      findings.push({ layer: 3, code: 'unreached', severity: 'warning', page, message: `no control that was tried opens page ${page}, so it was tried without params.` });
      await open(page, r.params(page));
      for (let next = queue.shift(); next; next = queue.shift()) await open(next.page, next.params);
    }
    for (const { page, at, act } of copies) await attempt(page, at, act);
    if (left > 0) findings.push({ layer: 3, code: 'untried', severity: 'warning', message: `${left} controls were not tried.` });
    return { findings, params: Object.fromEntries(opened) };
  };
}
