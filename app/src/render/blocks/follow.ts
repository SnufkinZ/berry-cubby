import type { RenderNode } from '../../protocol';

export function motionLinks(root: string, nodes: ReadonlyMap<string, RenderNode>) {
  const parents = new Map<string, string>();
  const order: string[] = [root];
  for (const id of order) {
    for (const child of nodes.get(id)?.children ?? []) {
      if (child === root || parents.has(child)) continue;
      parents.set(child, id);
      order.push(child);
    }
  }
  const present = new Set(order);
  const links = new Map(parents);
  const ignored: { node: string; pivot: string }[] = [];
  for (const id of order) {
    const pivot = nodes.get(id)?.follow;
    if (!pivot || !present.has(pivot)) continue;
    let ancestor: string | undefined = pivot;
    while (ancestor !== undefined && ancestor !== id) ancestor = links.get(ancestor);
    if (ancestor === id) ignored.push({ node: id, pivot });
    else links.set(id, pivot);
  }
  return { parents, links, ignored };
}

export function follows(id: string, pivot: string, links: ReadonlyMap<string, string>) {
  for (let ancestor = links.get(id); ancestor !== undefined; ancestor = links.get(ancestor)) {
    if (ancestor === pivot) return true;
  }
  return false;
}
