/** The size classifier (docs/design_her_view.md §4.6): the author's rules of 2026-11-28. */
import { compare } from '../history/compare';
import type { Provenance, RoomDocument, Size } from '../history/types';
import type { TreeNode } from '../template/ast';

interface Entry {
  page: string;
  hidden: boolean;
}

/** Every stored node with its page, and whether it or a container of it is hidden. */
function entries(document: RoomDocument) {
  const out = new Map<string, Entry>();
  for (const { name, tree } of document.pages) {
    (function walk(n: TreeNode, inherited: boolean) {
      const hidden = inherited || !!n.props?.hidden || n.bind?.hidden !== undefined;
      out.set(n.id, { page: name, hidden });
      n.children?.forEach(c => walk(c, hidden));
    })(tree, false);
  }
  return out;
}

export function classify(r: {
  before: RoomDocument;
  after: RoomDocument;
  herRoom: boolean;
  provenance: (node: string) => Provenance;
}): { size: Size; reasons: string[] } {
  if (r.herRoom) return { size: 'small', reasons: [] };
  const before = entries(r.before);
  const after = entries(r.after);
  const reasons: string[] = [];
  const users = (id: string) => {
    const p = r.provenance(id);
    return p.lastChanged?.actor === 'user' || (p.created !== 'blueprint' && p.created.actor === 'user');
  };
  for (const [id, old] of before) {
    const next = after.get(id);
    if (!next) {
      if (users(id)) reasons.push(`it removes ${id}, which the user made or last changed`);
    } else if (next.hidden && !old.hidden && users(id)) reasons.push(`it hides ${id}, which the user made or last changed`);
  }
  const { nodes } = compare(r.before, r.after).differences;
  const touched = new Map<string, Set<string>>();
  for (const id of [...nodes.added, ...nodes.removed, ...nodes.changed])
    for (const page of new Set([before.get(id)?.page, after.get(id)?.page]))
      if (page !== undefined) touched.set(page, (touched.get(page) ?? new Set()).add(id));
  const existed = new Set(r.before.pages.map(p => p.name));
  for (const [page, ids] of touched) {
    // A page the change adds held nothing of the user's (her_view §4.6).
    if (!existed.has(page)) continue;
    const stored = [...before.values()].filter(e => e.page === page).length;
    if (ids.size >= 3 && ids.size > stored / 2)
      reasons.push(`it touches ${ids.size} nodes on page ${page}, which had ${stored}: ${[...ids].join(', ')}`);
  }
  return { size: reasons.length ? 'major' : 'small', reasons };
}
