/** Pure grid layout. The caller supplies native text metrics in block units. */
import { roomCharacter } from './character';
import type { RenderNode } from '../../protocol';
import type { Art, ControlKind, StylePack } from '../../blocks/types';

/** The scrollable bottom inset belongs to the lit backdrop as well as the content. */
export function canvasHeight(contentRows: number, viewportPt: number, bottomPt: number, blockPt: number) {
  return Math.max(1, Math.ceil(viewportPt / blockPt), contentRows + Math.ceil(bottomPt / blockPt));
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PageBox extends Box {
  id: string;
  content: Box;
  clip?: Box;
  scrollHeight?: number;
  scrollParent?: string;
  layoutY?: number;
}
export type Size = Pick<Box, 'w' | 'h'>;
export type Measure = (node: RenderNode, width: number) => Size;
const controlTypes = new Set(['button', 'switch', 'checkbox', 'input', 'portal']);
export const isBlockControl = (type: string) => controlTypes.has(type);

export function skinFor(node: RenderNode, pack: StylePack, getArt: (hash: string) => Art | undefined) {
  if (node.type === 'me') return roomCharacter;
  const ref = node.skin ?? node.art;
  return ref ? getArt(ref) : isBlockControl(node.type) ? pack.skins[node.type as ControlKind] : undefined;
}

function whole(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.ceil(value)) : 0;
}

export function intersect(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  };
}

/** Find the deepest visible scroll region with content beyond its viewport. */
export function scrollAt(boxes: readonly PageBox[], x: number, y: number) {
  for (let i = boxes.length - 1; i >= 0; i--) {
    const box = boxes[i];
    if (box.scrollHeight === undefined || box.scrollHeight <= box.content.h) continue;
    const visible = box.clip ? intersect(box, box.clip) : box;
    if (x >= visible.x && x < visible.x + visible.w && y >= visible.y && y < visible.y + visible.h)
      return box;
  }
}

export function layoutPage(
  root: string,
  nodes: ReadonlyMap<string, RenderNode>,
  column: number,
  minHit: number,
  rtl: boolean,
  skin: (n: RenderNode) => Art | undefined,
  measure: Measure,
  chromeTop = 0,
  clearLegacyTop = false,
) {
  function layout(id: string, width: number, fill: boolean, minH = 0, scrollParent?: string): PageBox[] {
    const n = nodes.get(id)!;
    const art = skin(n);
    const nine = art?.base.find((s) => s.stretch?.kind === 'nine')?.stretch;
    const pad = whole(n.props.padding);
    const baseBorder = nine?.kind === 'nine' ? nine : { left: pad, right: pad, top: pad, bottom: pad };
    const border = id === root && n.type === 'page' && (n.props.clear === 'chrome' || clearLegacyTop)
      ? { ...baseBorder, top: pad + chromeTop }
      : baseBorder;
    const inner = Math.max(1, width - border.left - border.right);
    const gap = whole(n.props.gap);
    const text = measure(n, inner);
    let usedW = whole(text.w);
    let usedH = whole(text.h);
    const children: PageBox[][] = [];
    const row = n.type === 'row';
    const scrollable = n.type === 'scroll' && minH > 0;
    let cursor = 0;
    let line = 0;
    let lineHeight = 0;
    for (const childId of n.children ?? []) {
      const c = nodes.get(childId)!;
      const cell = n.type === 'canvas' ? c.cell : undefined;
      const stretch = fill && !row && (!n.props.align || n.props.align === 'stretch');
      const branch = layout(childId, cell?.w ?? inner, !!cell || stretch, cell?.h, scrollable ? id : scrollParent);
      const child = branch[0];
      let x = 0;
      let y = 0;
      if (cell) {
        x =
          cell.anchor === 'end'
            ? inner - child.w - cell.x
            : cell.anchor === 'center'
              ? Math.floor((inner - child.w) / 2) + cell.x
              : cell.x;
        y = cell.y + (cell.from === 'chrome' ? chromeTop : 0);
      } else if (row) {
        if (cursor > 0 && cursor + gap + child.w > inner) {
          line += lineHeight + gap;
          cursor = 0;
          lineHeight = 0;
        }
        x = cursor ? cursor + gap : 0;
        y = line;
        cursor = x + child.w;
        lineHeight = Math.max(lineHeight, child.h);
      } else {
        y = usedH + (children.length ? gap : 0);
      }
      usedW = Math.max(usedW, x + child.w);
      usedH = Math.max(usedH, y + child.h);
      children.push(branch);
      shift(branch, x, y);
    }
    const hit = isBlockControl(n.type) || n.type === 'me' || n.type === 'tap-area' ? minHit : 0;
    // Skin artwork is fitted after layout. Only the platform figure has an intrinsic size.
    const intrinsicW = n.type === 'me' ? (art?.base[0].w ?? 0) : 0;
    const intrinsicH = n.type === 'me' ? (art?.base[0].h ?? 0) : 0;
    const w = fill
      ? Math.max(width, hit)
      : Math.max(hit, Math.min(width, Math.max(intrinsicW, usedW + border.left + border.right)));
    let h = Math.max(intrinsicH, minH, usedH + border.top + border.bottom, hit);
    if (scrollable) h = minH;
    const content = {
      x: border.left,
      y: border.top,
      w: Math.max(0, w - border.left - border.right),
      h: Math.max(0, h - border.top - border.bottom),
    };
    const box: PageBox = { id, x: 0, y: 0, w, h, content, scrollParent };
    if (scrollable) box.scrollHeight = usedH;
    const result = [box];
    const rowHeights = new Map<number, number>();
    if (row)
      for (const [child] of children)
        rowHeights.set(child.y, Math.max(child.h, rowHeights.get(child.y) ?? 0));
    for (const branch of children) {
      const child = branch[0];
      const slack = (rowHeights.get(child.y) ?? child.h) - child.h;
      if (row && n.props.align === 'stretch') {
        child.h += slack;
        child.content.h += slack;
      }
      const dy =
        row && n.props.align === 'center'
          ? Math.floor(slack / 2)
          : row && n.props.align === 'end'
            ? slack
            : 0;
      let x = child.x;
      if (!row && n.type !== 'canvas') {
        if (n.props.align === 'center') x = Math.floor((content.w - child.w) / 2);
        if (n.props.align === 'end') x = content.w - child.w;
      }
      if (rtl) x = content.w - x - child.w;
      shift(branch, content.x + x - child.x, content.y + dy);
      result.push(...branch);
    }
    return result;
  }
  return layout(root, Math.max(1, Math.floor(column)), true);
}

function shift(branch: PageBox[], x: number, y: number) {
  for (const b of branch) {
    b.x += x;
    b.y += y;
    b.content.x += x;
    b.content.y += y;
  }
}

/** Project measured boxes in tree order. A viewport moves with its ancestors,
 * while its own offset applies only to its descendants. */
export function applyScroll(boxes: readonly PageBox[], offsets: ReadonlyMap<string, number>) {
  const regions = new Map<string, { shift: number; clip: Box }>();
  return boxes.map(base => {
    const parent = base.scrollParent === undefined ? undefined : regions.get(base.scrollParent);
    const shift = parent?.shift ?? 0;
    const box = parent ? {
      ...base, layoutY: base.y, y: base.y - shift,
      content: { ...base.content, y: base.content.y - shift }, clip: parent.clip,
    } : base;
    if (box.scrollHeight !== undefined) {
      const limit = Math.max(0, box.scrollHeight - box.content.h);
      regions.set(box.id, {
        shift: shift + Math.min(limit, whole(offsets.get(box.id))),
        clip: parent ? intersect(parent.clip, box.content) : box.content,
      });
    }
    return box;
  });
}
