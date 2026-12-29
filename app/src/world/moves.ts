/**
 * What happens on a place when its page changes (docs/ui/design_world_engine.md §4.2, block world §5.10):
 * pieces pop in, squash away or hop to their new cell, and blocks fly. It is made ready on the JS
 * thread together with the new picture and played by the UI thread over it. The pieces are cut out
 * of the pictures themselves, so nothing changes when they land.
 */
import { BlendMode, ClipOp, FilterMode, MipmapMode, Skia, type SkCanvas, type SkPaint, type SkPicture } from '@shopify/react-native-skia';

import { centreLighting, tinted } from '../blocks/centreLight';
import { MAX_PARTICLES, MAX_TRANSITION_MS, particleAt, spawn, type Particle } from '../blocks/effects';
import type { Raster } from '../blocks/stageA';
import type { ShaderScene, skyAt } from '../blocks/shaderBuffers';
import { diffPieces, popScale, squash, TIMING, type PieceBox } from '../blocks/transitions';
import type { ShaderPack, StylePack } from '../blocks/types';
import type { CanvasPiece } from '../render/blocks/BlockCanvas';
import { makeImage } from '../render/blocks/CanvasTiles';
import { addFollowerMoves, offsetAt, type Motion, type SceneMotion } from '../render/blocks/motion';
import { castOf, drawn as drawnOn, dropCast, type Cast } from './cast';
import { breathe, changedArea, readCells, type Rect } from './painter';

/** More than this at once is another page, not a change of this one. */
const MOST = 24;

export interface Moves {
  /** The page without what moves, where that makes a difference. */
  rest: Cast | null;
  actors: { cast: Cast; motion: Motion }[];
  /** By node: how its words move. Times count from the start. */
  texts: Record<string, Motion>;
  particles: Particle[];
  /** Ms until all of it is over. */
  span: number;
}

export interface Lamp { scene?: ShaderScene; shader: ShaderPack; sky: ReturnType<typeof skyAt> }
/** Blocks in the light where they fly. */
export function lit(particles: Particle[], { scene, shader, sky }: Lamp): Particle[] {
  if (!scene) return particles;
  return particles.map((p) => ({ ...p, rgb: parseInt(tinted('#' + p.rgb.toString(16).padStart(6, '0'), centreLighting(scene, shader, sky, p.x0, p.y0), 1, shader.grade.shoulder).slice(1), 16) }));
}
const spanOf = (particles: readonly Particle[]) => Math.max(0, ...particles.map((p) => p.born + p.life));
/** Blocks that fly by themselves: an effect of the page. */
export const flying = (particles: Particle[]): Moves => ({ rest: null, actors: [], texts: {}, particles: particles.slice(0, MAX_PARTICLES), span: spanOf(particles) });

interface Side { pieces: readonly CanvasPiece[]; motion: SceneMotion; picture: SkPicture }

/** An art that only stands in for another (place.ts) is no new drawing. */
const boxOf = (p: CanvasPiece, r: Raster): PieceBox => ({ id: p.id, art: p.hash.split('#')[0], x: p.x, y: p.y, layoutX: p.layoutX, layoutY: p.layoutY, w: r.w, h: r.h });

/** Lets go of what was played. */
export function overWith(m: Moves | null) {
  'worklet';
  if (!m) return;
  for (const { cast } of m.actors) dropCast(cast);
  if (m.rest) dropCast(m.rest);
}

/** Null when nothing moves. `without` draws the new page without some of its pieces. */
export async function movesBetween(before: Side, after: Side, more: {
  w: number; h: number; B: number; px: number; pack: StylePack; lamp: Lamp; seed: number;
  raster: (p: CanvasPiece) => Raster; without: (ids: ReadonlySet<string>) => SkPicture; stopped: () => boolean;
}): Promise<Moves | null> {
  const { w, h, B, px, pack, lamp, raster, stopped } = more;
  const boxes = (side: Side) => side.pieces.map((p) => boxOf(p, raster(p)));
  const changes = diffPieces(boxes(before), boxes(after));
  const groups = diffPieces(before.motion.boxes, after.motion.boxes);
  const returning = addFollowerMoves(groups, before.motion.boxes, after.motion.boxes, after.motion.links);
  if ((!changes.length && !groups.length) || changes.length > MOST) return null;

  const texts: Record<string, Motion> = {};
  const poses = new Map<string, Motion>();
  for (const c of groups) {
    if (c.kind === 'redraw') continue;
    const from = 'from' in c ? c.from : c.to, to = 'to' in c ? c.to : c.from, back = returning.has(c.id);
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    poses.set(c.id, texts[c.id] = { change: c.kind, start: 0, dx, dy, fromX: back ? 0 : -dx, fromY: back ? 0 : -dy, returning: back });
  }
  const nodeOf = (p: CanvasPiece) => p.node ?? p.id, moved = new Set(changes.filter((c) => c.kind === 'move').map((c) => c.id));
  const known = new Set(before.pieces.map((p) => p.id));
  for (const p of after.pieces) {
    const pose = poses.get(nodeOf(p));
    if (!pose?.returning || !known.has(p.id) || moved.has(p.id)) continue;
    const box = boxOf(p, raster(p));
    changes.push({ kind: 'move', id: p.id, from: box, to: { ...box, x: box.x + pose.dx, y: box.y + pose.dy } });
  }

  const out: Moves = { rest: null, actors: [], texts, particles: [], span: Object.keys(texts).length ? MAX_TRANSITION_MS : 0 };
  const t = pack.transitions, gone = new Map(before.pieces.map((p) => [p.id, p])), there = new Map(after.pieces.map((p) => [p.id, p]));
  let seed = more.seed;
  // Given up half way, nothing of it is left.
  let whole = false;
  try {
    for (const c of changes) {
      const piece = (c.kind === 'remove' ? gone : there).get(c.id)!, r = raster(piece);
      const from = 'from' in c ? c.from : c.to, to = 'to' in c ? c.to : c.from, back = c.kind === 'move' && returning.has(nodeOf(piece));
      const [ox, oy, s] = [r.offset.x, r.offset.y, ++seed];
      const fly = (type: string, at: Parameters<typeof spawn>[1]['at'], now: number) => out.particles.push(...lit(spawn(pack, { type, at, now, seed: s }), lamp));
      if (c.kind === 'redraw') {
        fly(t.redraw, { x: to.x + ox + r.w / 2, y: to.y + oy + r.h / 2 }, 0);
        continue;
      }
      const side = c.kind === 'remove' ? before : after;
      const cast = cut(side.picture, { x: piece.x + ox, y: piece.y + oy, w: r.w, h: r.h }, r, B, px);
      if (cast) {
        const [dx, dy] = [to.x - from.x, to.y - from.y];
        out.actors.push({ cast, motion: { change: c.kind, start: 0, dx, dy, fromX: back || c.kind !== 'move' ? 0 : -dx, fromY: back || c.kind !== 'move' ? 0 : -dy, returning: back } });
      }
      if (c.kind === 'remove') fly(t.remove, r.cells.flatMap((cell, i) => (cell ? [{ x: from.x + ox + (i % r.w), y: from.y + oy + Math.floor(i / r.w), rgb: parseInt(cell.colour.slice(1), 16) }] : [])), TIMING.squash);
      else if (c.kind === 'add') fly(t.add, { x: to.x + ox + r.w / 2, y: to.y + oy + r.h / 2 }, TIMING.pop * 0.5);
      else fly(t.move, { x: to.x + ox + r.w / 2, y: to.y + oy + r.h - 1 }, TIMING.hop);
      await breathe();
      if (stopped()) return null;
    }
    const away = new Set(out.actors.length ? changes.filter((c) => c.kind === 'move' || c.kind === 'add').map((c) => c.id) : []);
    if (away.size) {
      const rest = more.without(away);
      await breathe();
      if (stopped()) return null;
      const now = readCells(after.picture, w, h, B), bare = readCells(rest, w, h, B), at = now && bare && changedArea(now, bare, w, h);
      if (at) out.rest = await castOf(rest, at, B, px, stopped);
      if (stopped()) return null;
    }
    whole = true;
  } finally {
    if (!whole) overWith(out);
  }
  out.particles = out.particles.slice(0, MAX_PARTICLES);
  if (out.actors.length) out.span = MAX_TRANSITION_MS;
  out.span = Math.max(out.span, spanOf(out.particles));
  return out.span ? out : null;
}

/** A piece as it looks on a picture, in its own shape. */
function cut(picture: SkPicture, at: Rect, r: Raster, B: number, px: number): Cast | null {
  if (!r.w || !r.h) return null;
  const bytes = new Uint8Array(4 * r.w * r.h);
  r.cells.forEach((cell, i) => { if (cell) bytes.fill(255, 4 * i, 4 * i + 4); });
  const shape = makeImage({ w: r.w, h: r.h, bytes });
  if (!shape) return null;
  const only = Skia.Paint();
  only.setBlendMode(BlendMode.DstIn);
  const on = drawnOn(at, px, (canvas) => {
    canvas.save();
    canvas.scale(px / B, px / B);
    canvas.translate(-at.x * B, -at.y * B);
    canvas.drawPicture(picture);
    canvas.restore();
    canvas.drawImageRectOptions(shape, Skia.XYWHRect(0, 0, r.w, r.h), Skia.XYWHRect(0, 0, r.w * px, r.h * px), FilterMode.Nearest, MipmapMode.None, only);
  });
  const cast = on?.cast() ?? null;
  on?.done();
  shape.dispose();
  return cast;
}

function layCast(canvas: SkCanvas, { at, strips }: Cast, B: number, paint: SkPaint) {
  'worklet';
  for (const { y, rows, image } of strips)
    canvas.drawImageRectOptions(image, Skia.XYWHRect(0, 0, image.width(), image.height()), Skia.XYWHRect(at.x * B, (at.y + y) * B, at.w * B, rows * B), FilterMode.Nearest, MipmapMode.None, paint);
}

/** The moment `age` ms after the start, over the new still picture. */
export function playMoves(canvas: SkCanvas, m: Moves, age: number, B: number, density: number, paint: SkPaint) {
  'worklet';
  const aligned = (v: number) => Math.round(v * density) / density;
  if (age < MAX_TRANSITION_MS) {
    if (m.rest) {
      canvas.save();
      // What lies under it is the finished page, also where a pane lets it through.
      canvas.clipRect(Skia.XYWHRect(m.rest.at.x * B, m.rest.at.y * B, m.rest.at.w * B, m.rest.at.h * B), ClipOp.Intersect, false);
      layCast(canvas, m.rest, B, paint);
      canvas.restore();
    }
    for (const { cast, motion } of m.actors) {
      const { at } = cast, cx = (at.x + at.w / 2) * B, cy = (at.y + at.h / 2) * B, foot = (at.y + at.h) * B;
      canvas.save();
      if (motion.change === 'add') {
        const s = popScale(age / TIMING.pop);
        canvas.translate(cx, cy);
        canvas.scale(s, s);
        canvas.translate(-cx, -cy);
      } else if (motion.change === 'remove') {
        const { sx, sy } = squash(age / TIMING.squash);
        if (age >= TIMING.squash) canvas.scale(0, 0);
        canvas.translate(cx, foot);
        canvas.scale(sx, sy);
        canvas.translate(-cx, -foot);
      } else {
        const o = offsetAt(motion, age);
        canvas.translate(aligned(o.x * B), aligned(o.y * B));
      }
      layCast(canvas, cast, B, paint);
      canvas.restore();
    }
  }
  const block = Skia.Paint();
  for (const p of m.particles) {
    const at = particleAt(p, age);
    if (!at) continue;
    const size = Math.max(1, Math.round(B * density * at.size)) / density;
    block.setColor(Float32Array.of(((p.rgb >> 16) & 255) / 255, ((p.rgb >> 8) & 255) / 255, (p.rgb & 255) / 255, 1));
    canvas.drawRect(Skia.XYWHRect(aligned(at.x * B - size / 2), aligned(at.y * B - size / 2), size, size), block);
  }
  block.dispose();
}
