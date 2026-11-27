import { applyScroll, intersect, type PageBox } from './pageLayout';

export interface ScrollLayer {
  region: PageBox;
  children: PageBox[];
  layers: ScrollLayer[];
}

function translate(b: PageBox, dx: number, dy: number): PageBox {
  return { ...b, x: b.x + dx, y: b.y + dy,
    content: { ...b.content, x: b.content.x + dx, y: b.content.y + dy } };
}

/** A nested viewport belongs to its immediate scrolling parent. Keep a subtree in
 * the page compositor when stationary paint overlaps it in either stacking order. */
export function scrollLayers(boxes: PageBox[], paints: (id: string) => boolean) {
  const byParent = new Map<string | undefined, PageBox[]>();
  for (const b of boxes) {
    let children = byParent.get(b.scrollParent);
    if (!children) byParent.set(b.scrollParent, children = []);
    children.push(b);
  }
  const owned = new Set<string>();
  function split(region: PageBox, siblings: PageBox[], originX: number, originY: number): ScrollLayer | undefined {
    if (!region.scrollHeight || region.scrollHeight <= region.content.h) return;
    if (siblings.some(b => {
      if (!paints(b.id) && (b === region || b.scrollHeight === undefined)) return false;
      const area = intersect(b, region.content);
      return area.w > 0 && area.h > 0;
    })) return;
    const content = byParent.get(region.id) ?? [];
    const children: PageBox[] = [];
    const layers: ScrollLayer[] = [];
    for (const child of content) {
      if (child.scrollHeight !== undefined) {
        const nested = split(child, content, region.content.x, region.content.y);
        if (!nested && byParent.has(child.id)) return;
        if (nested) layers.push(nested);
      }
      children.push({ ...translate(child, -region.content.x, -region.content.y), scrollParent: undefined });
    }
    return { region: translate(region, -originX, -originY), children, layers };
  }
  const layers: ScrollLayer[] = [];
  const roots = byParent.get(undefined) ?? [];
  function mark(layer: ScrollLayer) {
    layer.children.forEach(b => owned.add(b.id));
    layer.layers.forEach(mark);
  }
  for (const region of roots) {
    const layer = split(region, roots, 0, 0);
    if (layer) {
      mark(layer);
      layers.push(layer);
    }
  }
  return { outer: boxes.filter(b => !owned.has(b.id)), layers };
}

/** Combine the page compositor's offsets with the live offsets of its separate canvases. */
export function projectScrollLayers(
  boxes: PageBox[], layers: ScrollLayer[], offsets: ReadonlyMap<string, number>, live: ReadonlyMap<string, number>,
) {
  const visible = new Map(offsets);
  function include(layer: ScrollLayer) {
    const row = live.get(layer.region.id);
    if (row !== undefined) visible.set(layer.region.id, row);
    layer.layers.forEach(include);
  }
  layers.forEach(include);
  return applyScroll(boxes, visible);
}
