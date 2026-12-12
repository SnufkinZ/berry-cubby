/** Layer 3: rendered layout (docs/design_her_view.md §4.4), on one trial render. */
import { MIN_CONTRAST, contrast } from '../blocks/colour';
import { MIN_HIT_PT, blockPt } from '../blocks/grid';
import { covers, type HitPiece } from '../blocks/hit';
import { worstFrameContrast } from '../blocks/shaderContrast';
import { fitSheet, selectSheets } from '../blocks/stageA';
import { composite, type Scene } from '../blocks/stageB';
import type { RGB } from '../blocks/types';
import { intersect, isBlockControl, type Box, type PageBox } from '../render/blocks/pageLayout';
import type { Render, VariantName } from '../view/trialRender';
import { DEPTH_CAP } from './layer2';
import type { Finding } from './findings';

/** One fix clears them all, so a page names only its first few nodes under a bar. */
const UNDER_CHROME_SHOWN = 3;
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const visible = (box: PageBox): Box => (box.clip ? intersect(box, box.clip) : box);

/** Where a label's glyphs are: centred down its frame, aligned across it. */
function glyphBox(r: Render, node: string): Box | undefined {
  const t = r.texts.find(f => f.node === node);
  const box = t ?? r.boxes.find(b => b.id === node)?.content;
  const size = r.sizes.get(node);
  const label = r.labels.get(node);
  if (!box || !size || !label || label.photo) return;
  const w = Math.min(size.w, box.w);
  const h = Math.min(size.h, box.h);
  const x = label.align === 'left' ? box.x : label.align === 'right' ? box.x + box.w - w : box.x + Math.floor((box.w - w) / 2);
  return { x, y: box.y + Math.floor((box.h - h) / 2), w, h };
}

/** The first cell of `box` that a later piece paints over. */
function coveredCell(box: Box, later: readonly HitPiece[]): { x: number; y: number; by: string } | undefined {
  for (const p of later) {
    const px = p.x + p.raster.offset.x, py = p.y + p.raster.offset.y;
    const area = intersect(box, { x: px, y: py, w: p.raster.w, h: p.raster.h });
    for (let y = area.y; y < area.y + area.h; y++)
      for (let x = area.x; x < area.x + area.w; x++) if (covers(p, x, y)) return { x, y, by: p.id };
  }
}

export function checkLayout(r: Render, variant: VariantName, page: string): Finding[] {
  const out: Finding[] = [];
  const add = (code: Finding['code'], node: string | undefined, message: string, fix?: string,
    severity: Finding['severity'] = 'error', at?: { x: number; y: number }) =>
    out.push({ layer: 3, code, severity, page, variant, message, ...(node !== undefined && { node }), ...(fix && { fix }), ...(at && { at }) });
  const boxes = new Map(r.boxes.map(b => [b.id, b]));
  const parent = new Map<string, string>();
  for (const n of r.nodes.values()) for (const c of n.children ?? []) parent.set(c, n.id);
  const inside = (id: string, ancestor: string) => {
    for (let p: string | undefined = id; p !== undefined; p = parent.get(p)) if (p === ancestor) return true;
    return false;
  };
  const lastPiece = new Map<string, number>();
  r.pieces.forEach((p, i) => lastPiece.set(p.id, i));
  /** Art drawn after a node, not counting what the node itself holds. */
  const laterArt = (id: string) => r.pieces.slice((lastPiece.get(id) ?? r.pieces.length) + 1)
    .filter(p => p.kind !== 'me' && !inside(p.id, id));
  const B = blockPt(r.variant.density);

  for (const p of r.problems) add('render-problem', undefined, p + '.');
  let underChrome = 0;

  for (const box of r.boxes) {
    const n = r.nodes.get(box.id)!;
    const up = parent.get(box.id);
    const holder = up === undefined ? undefined : boxes.get(up);
    const holderType = up === undefined ? undefined : r.nodes.get(up)!.type;

    const skin = n.skin ? r.art(n.skin) : undefined;
    if (skin) {
      const { sheets } = selectSheets(skin, { value: n.artValue });
      const fitted = sheets.map(s => fitSheet(s, box.w, box.h));
      const w = Math.max(0, ...fitted.map(s => s.w)), h = Math.max(0, ...fitted.map(s => s.h));
      const need = { w: box.content.x - box.x + box.content.w, h: box.content.y - box.y + box.content.h };
      if (w < need.w || h < need.h)
        add('skin-fit', box.id, `its skin is ${w}×${h} but its content needs ${need.w}×${need.h}.`, 'Give the sheet a nine or repeat stretch, or draw it larger.');
    }

    const size = r.sizes.get(box.id);
    const label = r.labels.get(box.id);
    if (size && label && !label.photo && (size.w > box.content.w || size.h > box.content.h)) {
      const over = { w: Math.max(0, size.w - box.content.w), h: Math.max(0, size.h - box.content.h) };
      add('text-overflow', box.id, `the label "${label.text.slice(0, 40)}" overflows its frame by ${over.w ? `${over.w} blocks across` : `${over.h} blocks down`}.`,
        over.w ? `Widen ${box.id} to ${box.w + over.w} or shorten the label.` : `Make ${box.id} ${box.h + over.h} tall or shorten the label.`);
    }

    if (isBlockControl(n.type) || n.type === 'tap-area') {
      const least = Math.ceil(MIN_HIT_PT / B - 1e-9);
      if (box.w < least || box.h < least) add('tap-size', box.id, `its tap box is ${box.w}×${box.h} blocks.`, `Make it at least ${least}×${least}.`);
    }

    if (holder && holderType !== 'canvas' && holderType !== 'scroll') {
      const piece = r.pieces.find(p => p.id === box.id);
      if (piece && (box.x < holder.x || box.y < holder.y || box.x + box.w > holder.x + holder.w || box.y + box.h > holder.y + holder.h))
        add('containment', box.id, `its ${box.w}×${box.h} box leaves its container ${up} (${holder.w}×${holder.h}).`, `Make it at most ${holder.content.w}×${holder.content.h}, or move it to a canvas.`);
    }
    if (holder && holderType === 'canvas' && (box.x < holder.content.x || box.x + box.w > holder.content.x + holder.content.w)) {
      const over = Math.max(holder.content.x - box.x, box.x + box.w - holder.content.x - holder.content.w);
      add('canvas-width', box.id, `it passes the edge of its canvas by ${over} blocks.`, `Move it ${over} blocks inward.`, 'warning');
    }

    if (isBlockControl(n.type)) {
      const later = laterArt(box.id);
      const inner = !label?.text && n.art ? { ...box } : undefined;
      const focus = n.skin ? skin : undefined;
      const face = glyphBox(r, box.id) ?? inner;
      const hit = face && coveredCell(face, later);
      if (hit) add('control-covered', box.id, `${hit.by} covers its label.`, `Move ${hit.by} away or behind ${box.id}.`, 'error', { x: hit.x, y: hit.y });
      else if (focus?.states?.focus?.sheets && !n.props.disabled) {
        const ring = focus.states.focus.sheets.map(s => fitSheet(s, box.w, box.h));
        outer: for (const s of ring)
          for (const [y, row] of s.rows.entries())
            for (let x = 0; x < row.length; x++) {
              if (row[x] === '.') continue;
              const cell = { x: box.x + x, y: box.y + y };
              const by = later.find(p => covers(p, cell.x, cell.y));
              if (!by) continue;
              add('control-covered', box.id, `${by.id} covers its focus ring.`, `Move ${by.id} away or behind ${box.id}.`, 'error', cell);
              break outer;
            }
      }
      for (const other of r.boxes.slice(r.boxes.indexOf(box) + 1))
        if (r.nodes.get(other.id)!.type === 'tap-area' && !inside(other.id, box.id) && overlaps(visible(other), visible(box)))
          add('control-covered', box.id, `tap area ${other.id} overlaps its tap box.`, `Move ${other.id} away or behind ${box.id}.`);
    }
    if (r.chrome && (isBlockControl(n.type) || n.type === 'text-frame')) {
      const seen = visible(box);
      // A page longer than the window scrolls, and what is at its foot comes up above the bar.
      const scrolls = r.screenRows !== undefined && r.boxes[0].h > r.screenRows;
      const foot = r.screenRows !== undefined && !scrolls ? r.screenRows - r.chrome.bottom : undefined;
      const inCanvas = holderType === 'canvas';
      const fix = inCanvas ? 'Place it with "from":"chrome" in its cell, so its y counts from below the top bar.'
        : 'Give the page "clear":"chrome" in its props, so what is on it starts below the top bar.';
      if (seen.h > 0 && seen.y < r.chrome.top && underChrome++ < UNDER_CHROME_SHOWN)
        add('under-chrome', box.id, `it is under the top bar on a phone with a tall top (the bar covers ${r.chrome.top} rows; it starts at row ${seen.y}).`, fix, 'warning');
      else if (foot !== undefined && seen.h > 0 && seen.y + seen.h > foot && underChrome++ < UNDER_CHROME_SHOWN)
        add('under-chrome', box.id, `it is under the bottom bar (the bar covers the last ${r.chrome.bottom} rows, and this page does not scroll).`,
          'Move it up, or leave room at the foot of the page.', 'warning');
    }

    if (n.type === 'me')
      for (const other of r.boxes)
        if (r.nodes.get(other.id)!.type === 'tap-area' && overlaps(visible(other), visible(box)))
          add('me-covered', other.id, `this tap area overlaps ${box.id}.`, `Move it away from ${box.id}.`);
  }

  // Text against what is drawn beneath it, in daylight.
  const width = r.boxes[0].w, height = Math.max(1, ...r.boxes.map(b => b.y + b.h));
  let whole: Scene | undefined;
  for (const t of r.texts) {
    if (t.photo) continue;
    const n = r.nodes.get(t.node)!;
    const label = r.labels.get(t.node)!;
    const glyphs = glyphBox(r, t.node);
    if (!glyphs || !glyphs.w || !glyphs.h) continue;
    const later = laterArt(t.node);
    const hit = isBlockControl(n.type) ? undefined : coveredCell(glyphs, later);
    if (hit) add('text-covered', t.node, `${hit.by} covers its text.`, `Move ${hit.by} away or behind ${t.node}.`, 'warning', { x: hit.x, y: hit.y });
    const below = r.placed.length - r.pieces.length + (lastPiece.get(t.node) ?? r.pieces.length - 1) + 1;
    const free = !r.placed.slice(below).some(p => overlaps(glyphs, { x: p.x, y: p.y, w: p.raster.w, h: p.raster.h }));
    const scene = free ? (whole ??= composite(r.placed, width, height, r.pack)) : composite(r.placed.slice(0, below), width, height, r.pack);
    const backgrounds = new Set<RGB>();
    for (let y = Math.max(0, glyphs.y); y < Math.min(height, glyphs.y + glyphs.h); y++)
      for (let x = Math.max(0, glyphs.x); x < Math.min(width, glyphs.x + glyphs.w); x++) {
        const c = scene.colour[y * width + x];
        if (c) backgrounds.add(c);
      }
    if (!backgrounds.size) continue;
    const bold = label.weight === 'bold' || Number(label.weight) >= 700;
    const large = (label.size ?? 16) * r.variant.textScale >= (bold ? 18.67 : 24);
    const least = large ? MIN_CONTRAST.large : MIN_CONTRAST.small;
    const ratio = worstFrameContrast(backgrounds, [t.colour, label.outline, label.glow].filter((c): c is RGB => !!c));
    if (ratio >= least) continue;
    const readable = Object.entries(r.pack.text).filter(([, ink]) => [...backgrounds].every(bg => contrast(ink, bg) >= least)).map(([name]) => name);
    add('contrast', t.node, `${label.colour} text is ${ratio.toFixed(1)}:1 here, below ${least}.`,
      readable.length ? `Readable here: ${readable.join(', ')}.` : 'No text colour is readable here; put a plain block behind it.', 'warning');
  }

  const sheets = r.depth;
  if (sheets.max > DEPTH_CAP) add('depth', undefined, `${sheets.max} sheets cover one cell.`, `Use at most ${DEPTH_CAP}.`, 'error', { x: sheets.x, y: sheets.y });
  return out;
}

/** Text measured under the shader layer's light (block world §7.1): what `checkShaderContrast` reports. */
export interface LitContrast {
  node: string;
  exposure: 'brightest' | 'darkest';
  hour: number;
  ratio: number;
  minimum: number;
  /** The text colour's name in the pack. */
  colour: string;
}

const clock = (hour: number) => {
  const minutes = Math.round(hour * 60) % (24 * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

/**
 * Her findings for text under the room's light. At the brightest light it is
 * a warning, unless the daylight check already named that text. At the
 * darkest light it is advice: night may be dim, but she is told to light it.
 */
export function litFindings(results: readonly LitContrast[], variant: VariantName, page: string, named: ReadonlySet<string>): Finding[] {
  return results.flatMap((c): Finding[] => {
    const base = { layer: 3 as const, code: 'contrast' as const, page, variant, node: c.node };
    const ratio = `${c.ratio.toFixed(1)}:1`;
    if (c.exposure === 'brightest')
      return named.has(c.node) ? [] : [{ ...base, severity: 'warning',
        message: `${c.colour} text is ${ratio} under the room's brightest light (${clock(c.hour)}), below ${c.minimum}.`,
        fix: 'Give it an outline, or a text colour that stands apart from what is beneath it.' }];
    return [{ ...base, severity: 'advice',
      message: `at night (${clock(c.hour)}) its ${c.colour} text is ${ratio}, below ${c.minimum}.`,
      fix: 'Light it: a light near it, a longer light-reach or larger light-core, or an area light across its row. Or give it an outline, set its lit, or use another text colour.' }];
  });
}
