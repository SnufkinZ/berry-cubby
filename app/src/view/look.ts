/**
 * Her picture of a page (docs/design_her_view.md §4.3.1): what to draw, where
 * each moment goes, and the words that go with it. The drawing is passed in.
 */
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import { blockPt } from '../blocks/grid';
import type { ShaderPack } from '../blocks/types';
import { actOn } from '../checker/codeTrial';
import type { TrialAct } from '../engine/host/layer';
import type { RoomDocument } from '../history/types';
import type { NodeId, RenderNode } from '../protocol';
import type { Box } from '../render/blocks/pageLayout';
import type { PictureRequest } from '../render/blocks/pagePicture';
import { ViewError } from './herView';
import type { LabelContext } from './measure';
import { TrialFailed, type Render } from './trialRender';

export interface LookRequest {
  room: string;
  page?: string;
  node?: string;
  region?: Box;
  hour?: number;
  acts?: { node: string; value?: string }[];
  shots?: number;
  seconds?: number;
  /** The document of her draft, instead of the head's. */
  draft?: RoomDocument;
}
export interface Look {
  text: string;
  picture: { url: string; w: number; h: number };
}

export const MAX_ACTS = 8;
export const MAX_MOMENTS = 9;
const MAX_SIDE = 2048;
const MAX_PIXELS = 2_400_000;
const GAP = 8;
const PAGE_SCALE = 2;
const PART_SCALE = 4;

export interface LookDeps {
  head(room: string): { version: number; document: RoomDocument };
  context(): Promise<LabelContext>;
  hour(): number;
  steps(r: { room: string; page: string; document: RoomDocument; hour?: number },
    acts?: (nodes: ReadonlyMap<NodeId, RenderNode>) => TrialAct[]): Promise<Render[]>;
  draw(r: PictureRequest): Promise<string>;
}

/** The columns and block size, in pixels, that show `count` cells largest. */
export function grid(count: number, crop: Box, B: number, scale: number) {
  let best = { cols: 1, rows: count, px: 0 };
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const w = (MAX_SIDE - GAP * (cols - 1)) / (cols * crop.w);
    const h = (MAX_SIDE - GAP * (rows - 1)) / (rows * crop.h);
    // Leaves room for the gaps and for rounding up to whole pixels.
    const area = Math.sqrt((MAX_PIXELS * 0.97) / (cols * rows * crop.w * crop.h));
    const px = Math.min(w, h, area, B * scale);
    if (px > best.px + 1e-9) best = { cols, rows, px };
  }
  return { ...best, px: best.px >= 1 ? Math.floor(best.px + 1e-9) : best.px };
}

const copiesOf = (r: Render, id: string) => r.boxes.filter(b => b.id === id || b.id.startsWith(id + '#'));

export function createLook(d: LookDeps) {
  return async (r: LookRequest): Promise<Look> => {
    const head = d.head(r.room);
    const { version } = head;
    const document = r.draft ?? head.document;
    const page = r.page ?? document.pages[0].name;
    if (!document.pages.some(p => p.name === page))
      throw new ViewError('unknown-page', `No page "${page}". Pages: ${document.pages.map(p => p.name).join(', ')}`);
    const ctx = await d.context();
    const acts = r.acts ?? [];
    const shots = r.shots ?? 1;
    if (acts.length > MAX_ACTS) throw new ViewError('bad-region', `At most ${MAX_ACTS} acts`);
    if (!Number.isInteger(shots) || shots < 1 || acts.length + shots > MAX_MOMENTS)
      throw new ViewError('bad-region', `At most ${MAX_MOMENTS} moments: one, one more for every act, and the further shots`);
    const seconds = r.seconds ?? 2;
    if (!(seconds > 0 && seconds <= 10)) throw new ViewError('bad-region', 'seconds is above 0 and at most 10');
    if (r.hour !== undefined && !(r.hour >= 0 && r.hour <= 24)) throw new ViewError('bad-region', 'hour is 0 to 24');
    const hour = r.hour === undefined ? d.hour() : r.hour % 24;

    const plan = (nodes: ReadonlyMap<NodeId, RenderNode>) => acts.map(({ node, value }) => {
      const found = [...nodes.values()].filter(n => {
        const id = n.id.slice(n.id.indexOf('/') + 1);
        return id === node || id.startsWith(node + '#');
      });
      const act = found.map(n => actOn(n, value ?? undefined)).find(a => !!a);
      if (!act) throw new ViewError('unknown-node', found.length
        ? `"${node}" takes no tap, change or input now` : `No node "${node}" is shown on page ${page}`);
      return act;
    });
    let renders: Render[];
    try {
      renders = await d.steps({ room: r.room, page, document, ...(r.hour !== undefined && { hour }) }, acts.length ? plan : undefined);
    } catch (e) {
      if (e instanceof TrialFailed) throw new ViewError('bad-region', `The page could not be drawn. ${e.message}`);
      throw e;
    }

    const B = blockPt(ctx.density);
    const rows = Math.ceil((ctx.height ?? 0) / B);
    const scenes = renders.map(render => ({ render, ...render.scene(rows), w: render.boxes[0].w, h: Math.max(1, rows, render.boxes[0].h) }));
    const full: Box = { x: 0, y: 0, w: scenes[0].w, h: Math.max(...scenes.map(s => s.h)) };
    const crop = cropFor(r, renders, full, page);
    const part = crop.w < full.w || crop.h < full.h;

    const last = scenes.length - 1;
    const moments: { scene: (typeof scenes)[number]; at: number; what: string }[] = scenes.map((scene, i) =>
      ({ scene, at: 0, what: i === 0 ? (acts.length ? 'before' : '0 s') : `after ${acts[i - 1].node}` }));
    for (let i = 1; i < shots; i++) {
      const at = (seconds * 1000 * i) / (shots - 1);
      moments.push({ scene: scenes[last], at, what: `${acts.length ? 'then ' : ''}${Math.round(at) / 1000} s` });
    }
    const { cols, rows: lines, px } = grid(moments.length, crop, B, part ? PART_SCALE : PAGE_SCALE);
    const cell = { w: Math.ceil(crop.w * px), h: Math.ceil(crop.h * px) };
    const w = cols * cell.w + (cols - 1) * GAP, h = lines * cell.h + (lines - 1) * GAP;
    const shaderPack: ShaderPack = ctx.shaderPack ?? WARM_CABIN_SHADER;
    const url = await d.draw({
      moments: moments.map(({ scene, at }, i) => ({
        pieces: scene.pieces, texts: scene.texts, w: scene.w, h: scene.h, at,
        left: (i % cols) * (cell.w + GAP), top: Math.floor(i / cols) * (cell.h + GAP),
      })),
      crop, B, px, w, h, pack: ctx.pack, shader: ctx.shader !== false, shaderPack, hour, fontScale: ctx.fontScale,
    });
    const scale = px / B;
    const text = [
      `Picture of room:${r.room} page:${page} ${r.draft ? 'draft on ' : ''}version:${version}, ${w}×${h} pixels, at ${clock(hour)}.`,
      `It shows blocks ${crop.x},${crop.y} ${crop.w}×${crop.h}; a block is ${Math.round(px * 100) / 100} pixels here and ${Math.round(B * 100) / 100} points on the screen.`,
      ...(moments.length > 1 ? [`${cols} by ${lines} cells, left to right, then down: ${moments.map((m, i) => `${i + 1} ${m.what}`).join(', ')}.`] : []),
      ...(scale < 1 ? ['It was shrunk below the size on the screen. Look at a node or a region for detail.'] : []),
      ...(acts.length ? ['Nothing was really tapped or written.'] : []),
    ].join('\n');
    return { text, picture: { url, w, h } };
  };
}

const clock = (hour: number) => {
  const minutes = Math.round(hour * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

function cropFor(r: LookRequest, renders: readonly Render[], full: Box, page: string): Box {
  let box = full;
  if (r.node !== undefined) {
    const boxes = renders.flatMap(x => copiesOf(x, r.node!)).filter(b => b.w > 0 && b.h > 0);
    if (!boxes.length) throw new ViewError('unknown-node', `No node "${r.node}" is shown on page ${page}`);
    const x = Math.min(...boxes.map(b => b.x)) - 2, y = Math.min(...boxes.map(b => b.y)) - 2;
    box = { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) + 2 - x, h: Math.max(...boxes.map(b => b.y + b.h)) + 2 - y };
  } else if (r.region) box = r.region;
  const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
  const out = { x, y, w: Math.min(full.w, Math.ceil(box.x + box.w)) - x, h: Math.min(full.h, Math.ceil(box.y + box.h)) - y };
  if (out.w < 1 || out.h < 1) throw new ViewError('bad-region', `That lies outside the page, which is ${full.w}×${full.h} blocks`);
  return out;
}
