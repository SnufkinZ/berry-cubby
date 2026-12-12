/**
 * The trial render (docs/design_her_view.md §4.2): lays a candidate document
 * out offscreen with the renderer's own functions, in one variant. Render
 * nodes come from the engine's trial expansion (design_isolated_engine §4.3),
 * labels from the measure host. Nothing is shown and nothing is changed.
 */
import { columnBlocks, blockPt, minHitBlocks, NARROW_COLUMN_PT, DENSITIES } from '../blocks/grid';
import { covers, type HitPiece, type TextBox } from '../blocks/hit';
import { makeSceneBuilder, type Tick } from '../blocks/playback';
import { fitSheet, selectSheets } from '../blocks/stageA';
import type { Placed } from '../blocks/stageB';
import type { Art, BlockRef, StylePack } from '../blocks/types';
import type { SkyReading } from '../blocks/skyClock';
import type { RoomPackage } from '../engine/types';
import type { TrialAct, TrialInstance, TrialPage, TrialResult } from '../engine/host/layer';
import { hashObject } from '../history/objects';
import { packageFromDocument } from '../history/packages';
import type { RoomDocument } from '../history/types';
import type { NodeId, RenderNode } from '../protocol';
import { applyScroll, layoutPage, skinFor, type PageBox, type Size } from '../render/blocks/pageLayout';
import { sceneFor } from '../render/blocks/pageScene';
import { labelBlocks, pageLabel, type Label } from '../render/blocks/pageText';
import type { LabelContext, LabelProbe, Measurer } from './measure';

/** design_her_view §4.1. `density` is the pixel ratio the column is laid out at. */
export interface Variant {
  column: number;
  textScale: number;
  language: string;
  pack: string;
  density: number;
}
export type VariantName = 'current' | 'narrow';

/** The checker's fixed narrow variant: column 320 at the largest text scale, at the density with the fewest blocks. */
export const FONT_SCALE_MAX = 2;
export function variantFor(name: VariantName, ctx: LabelContext): Variant {
  if (name === 'current')
    return { column: ctx.column, textScale: ctx.fontScale, language: ctx.language, pack: ctx.pack.id, density: ctx.density };
  const density = [...DENSITIES].sort((a, b) =>
    columnBlocks(NARROW_COLUMN_PT, a).blocks - columnBlocks(NARROW_COLUMN_PT, b).blocks)[0];
  return { column: NARROW_COLUMN_PT, textScale: FONT_SCALE_MAX, language: ctx.language, pack: ctx.pack.id, density };
}

export interface Render {
  variant: Variant;
  /** The page's root node, and every node by its document id. */
  root: NodeId;
  nodes: ReadonlyMap<NodeId, RenderNode>;
  boxes: PageBox[];
  pieces: HitPiece[];
  texts: TextBox[];
  labels: ReadonlyMap<NodeId, Label>;
  /** Each label's measured size, in blocks. */
  sizes: ReadonlyMap<NodeId, Size>;
  /** The backdrop, then every piece, as stage B composites them. */
  placed: readonly Placed[];
  pack: StylePack;
  art: (hash: string) => Art | undefined;
  /** The most sheets over one cell, and where. */
  depth: { max: number; x: number; y: number };
  top: (x: number, y: number) => { block: BlockRef; node: string; depth: number } | null;
  problems: string[];
  /** What the screen draws, at least `rows` blocks high, every list at its top. */
  scene: (rows: number) => ReturnType<typeof sceneFor>;
  /** The state revision the nodes were expanded at. */
  revision: string;
  /** The blocks the shell's bands cover, as the request gave them (navigation §5.10). */
  chrome?: { top: number; bottom: number };
  /** The window's height in blocks, when the measure host knows it. */
  screenRows?: number;
}

export interface TrialRequest {
  room: string;
  instance: TrialInstance;
  document: RoomDocument;
  variant: Variant;
  sky?: SkyReading;
}

export class TrialFailed extends Error {
  constructor(readonly code: 'render-failed' | 'unverified', detail: string) {
    super(detail);
  }
}

type Expand = (r: { pkg: RoomPackage; instance: TrialInstance; sky?: SkyReading; acts?: readonly TrialAct[] }) => Promise<TrialResult>;
const TRIAL_PREFIX = 'trial/';
const STILL: Tick = { at: 0, phase: 0, ripple: 0, frames: {} };

/** Renders without ids' instance prefix, so the view and findings name document ids. */
function unprefix(nodes: ReadonlyMap<NodeId, RenderNode>): Map<NodeId, RenderNode> {
  const strip = (id: string) => (id.startsWith(TRIAL_PREFIX) ? id.slice(TRIAL_PREFIX.length) : id);
  const out = new Map<NodeId, RenderNode>();
  for (const n of nodes.values()) {
    const node: RenderNode = { ...n, id: strip(n.id) };
    if (n.children) node.children = n.children.map(strip);
    if (n.follow !== undefined) node.follow = strip(n.follow);
    out.set(node.id, node);
  }
  return out;
}

export function createTrialRender(deps: { expand: Expand; measurer: () => Promise<Measurer>; readArt?: (hash: string) => Art | undefined }) {
  /** The page before the acts, then after each of them. */
  async function steps(r: TrialRequest, actsOn?: (nodes: ReadonlyMap<NodeId, RenderNode>) => TrialAct[]): Promise<Render[]> {
      const pkg = packageFromDocument(r.room, r.document);
      let expanded = await deps.expand({ pkg, instance: r.instance, sky: r.sky });
      if (expanded.ok && actsOn)
        expanded = await deps.expand({ pkg, instance: r.instance, sky: r.sky, acts: actsOn(expanded.nodes) });
      if (!expanded.ok) throw new TrialFailed('render-failed', `${expanded.reason}: ${expanded.detail}`);
      let m: Measurer;
      try {
        m = await deps.measurer();
      } catch (e) {
        throw new TrialFailed('unverified', e instanceof Error ? e.message : 'The measure host is unavailable');
      }
      const arts = new Map(Object.values(r.document.arts).map(a => [hashObject(a), a] as const));
      const getArt = (hash: string) => arts.get(hash) ?? deps.readArt?.(hash);
      const { revision } = expanded;
      const out: Render[] = [];
      for (const page of [expanded, ...expanded.after] as TrialPage[]) {
        const root = page.root.startsWith(TRIAL_PREFIX) ? page.root.slice(TRIAL_PREFIX.length) : page.root;
        out.push(await layOut(r.variant, m, root, unprefix(page.nodes), getArt, revision, r.instance.chrome));
      }
      return out;
  }
  return { steps, render: async (r: TrialRequest): Promise<Render> => (await steps(r))[0] };
}

async function layOut(variant: Variant, m: Measurer, root: NodeId, nodes: Map<NodeId, RenderNode>,
  getArt: (hash: string) => Art | undefined, revision: string, chrome?: { top: number; bottom: number }): Promise<Render> {
  const chromeTop = chrome?.top ?? 0;
  const ctx = m.context();
  const { pack } = ctx;
  const problems: string[] = [];
  const B = blockPt(variant.density);
  const column = columnBlocks(variant.column, variant.density).blocks;
  const minHit = minHitBlocks(variant.density);
  const systemScale = variant.textScale === ctx.fontScale;
  const labels = new Map<NodeId, Label>();
  const keyOf = (label: Label, w: number) => JSON.stringify([label.photo?.uri, label.text, label.size, label.family, label.weight, label.maxLines, w]);
  const sizes = new Map<NodeId, Size>();
  const metrics = new Map<string, Size>();
  const probes = new Map<string, LabelProbe>();
  const run = (collect: boolean) => layoutPage(root, nodes, column, minHit, ctx.rtl, n => skinFor(n, pack, getArt), (n, w) => {
    const label = pageLabel(n, pack, ctx.format, ctx.script, ctx.rtl, ctx.zoom);
    if (!label) return { w: 0, h: 0 };
    labels.set(n.id, label);
    if (label.photo && n.cell?.h) return { w: 0, h: 0 };
    const key = keyOf(label, w);
    const size = metrics.get(key);
    if (size) {
      sizes.set(n.id, size);
      return size;
    }
    if (collect) probes.set(key, { label, maxWidth: w * B, ...(!systemScale && { fontScale: variant.textScale }) });
    return { w: 0, h: 0 };
  }, chromeTop);
  if (!nodes.has(root)) throw new TrialFailed('render-failed', 'The page has no root node');
  // Measure every label the page needs in one batch, then lay out again; a size can change a width, so repeat until stable.
  let boxes = run(true);
  for (let round = 0; probes.size && round < 4; round++) {
    const batch = [...probes];
    probes.clear();
    const measured = await m.measure(batch.map(([, p]) => p));
    batch.forEach(([key], i) => metrics.set(key, labelBlocks(measured[i].width, measured[i].height, B)));
    boxes = run(true);
  }
  if (probes.size) problems.push('text_unsettled: labels kept changing width');

  const scene = sceneFor(boxes, nodes, pack, getArt, n => labels.get(n.id));
  const builder = makeSceneBuilder(pack);
  const pieces: HitPiece[] = scene.pieces.filter(p => !p.pageBackdrop).map(p => ({
    id: p.node ?? p.id,
    paintOnly: p.node !== undefined,
    frameGrip: p.skinnedFrame ? p.size : undefined,
    kind: p.kind ?? 'art',
    x: p.x,
    y: p.y,
    raster: builder.raster(p, STILL),
    clip: p.clip,
  }));
  for (const p of pieces) for (const ref of p.raster.unknown) problems.push(`unknown_block: ${p.id} ${ref}`);
  const order = new Map(pieces.map((p, i) => [p.id, i]));
  const texts: TextBox[] = scene.texts.map(t => ({
    node: t.node, x: t.x, y: t.y, w: t.w, h: t.h, clip: t.clip, photo: !!t.photo,
    order: order.get(t.node) ?? -1,
    colour: pack.text[t.colour] ?? Object.values(pack.text)[0],
  }));
  const top = (x: number, y: number) => {
    let found: { block: BlockRef; node: string; depth: number } | null = null;
    let depth = 0;
    for (const p of pieces) {
      if (!covers(p, x, y)) continue;
      depth++;
      const cell = p.raster.cells[(y - p.y - p.raster.offset.y) * p.raster.w + (x - p.x - p.raster.offset.x)]!;
      found = { block: cell.ref, node: p.id, depth };
    }
    return found && { ...found, depth };
  };
  const placed: Placed[] = scene.pieces.map(p => ({ raster: builder.raster(p, STILL), x: p.x, y: p.y, ...(p.pageBackdrop && { pageBackdrop: true as const }), ...(p.light && { light: p.light }) }));
  const drawn = applyScroll(boxes, new Map());
  const sceneAt = (rows: number) => sceneFor(drawn, nodes, pack, getArt, n => labels.get(n.id), undefined, undefined,
    Math.max(1, rows, boxes[0].h), boxes[0].w, true);
  const screenRows = ctx.height ? Math.floor(ctx.height / B) : undefined;
  return { variant, root, nodes, boxes, scene: sceneAt, pieces, texts, labels, sizes, placed, pack, art: getArt, depth: deepest(scene.pieces), top, problems, revision,
    ...(chrome && { chrome }), ...(screenRows && { screenRows }) };
}

/** Counts sheets per cell; a page with few sheets in all cannot be deep. */
function deepest(pieces: ReturnType<typeof sceneFor>['pieces']) {
  const counts = new Map<string, number>();
  const worst = { max: 0, x: 0, y: 0 };
  const stacks = pieces.filter(p => !p.pageBackdrop).map(p => ({ p, sheets: selectSheets(p.art, p.variant).sheets }));
  if (stacks.reduce((sum, s) => sum + s.sheets.length, 0) <= 16) return worst;
  for (const { p, sheets } of stacks)
    for (const s of sheets) {
      const fitted = p.size ? fitSheet(s, p.size.w, p.size.h) : s;
      fitted.rows.forEach((row, y) => [...row].forEach((ch, x) => {
        if (ch === '.') return;
        const key = `${p.x + x},${p.y + y}`;
        const n = (counts.get(key) ?? 0) + 1;
        counts.set(key, n);
        if (n > worst.max) Object.assign(worst, { max: n, x: p.x + x, y: p.y + y });
      }));
    }
  return worst;
}
