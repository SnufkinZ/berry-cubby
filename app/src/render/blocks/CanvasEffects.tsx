import {
  ColorMatrix,
  createPicture,
  FilterMode,
  Group,
  Image,
  MipmapMode,
  Paint,
  Picture,
  Skia,
  type SkImage,
} from '@shopify/react-native-skia';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDerivedValue, useSharedValue, type SharedValue } from 'react-native-reanimated';

import { centreLighting, tinted } from '../../blocks/centreLight';
import { addParticles, MAX_TRANSITION_MS, particleAt, spawn, type Particle } from '../../blocks/effects';
import { makeSceneBuilder, sceneTiles, type Piece } from '../../blocks/playback';
import { materialPack, type ShaderScene, type skyAt } from '../../blocks/shaderBuffers';
import { composite } from '../../blocks/stageB';
import {
  diffPieces,
  popScale,
  squash,
  TIMING,
  type PieceBox,
} from '../../blocks/transitions';
import type { ShaderPack, StylePack } from '../../blocks/types';
import type { BlockCanvasProps, CanvasPiece } from './BlockCanvas';
import { addFollowerMoves, offsetAt, type Motion, type SceneMotion } from './motion';
import { BUILD, buildTiming, LAY_POP_MS, layPlan } from '../../blocks/herBuild';
import { makeImage } from './CanvasTiles';

const NEAREST = { filter: FilterMode.Nearest, mipmap: MipmapMode.None } as const;

const boxOf = (p: CanvasPiece, r: { w: number; h: number }): PieceBox => ({
  id: p.id,
  art: p.hash,
  x: p.x,
  y: p.y,
  layoutX: p.layoutX,
  layoutY: p.layoutY,
  w: r.w,
  h: r.h,
});

/**
 * Her build as the canvas sees it (design_block_world §5.10.1): the build
 * waiting for this page, the page as last shown, and how to place a node.
 */
export interface CanvasBuild {
  peek(): { ranks: ReadonlyMap<string, number>; fresh: boolean } | undefined;
  take(): void;
  lastShown(): readonly unknown[] | undefined;
  shown(picture: readonly unknown[]): void;
  onFinish(listener: () => void): () => void;
  /** A rendered node's parent, as last seen. */
  parentOf(id: string): string | undefined;
  /** Whether a node's art is laid by columns, left to right: a music wall. */
  columns(node: string): boolean;
  /** The piece her build is at now, in page blocks; null when it ends. */
  focus(at: { x: number; y: number; w: number; h: number } | null): void;
}

/** A rendered node id (`instance/id`) as the room document names it. */
const docId = (id: string) => id.slice(id.indexOf('/') + 1);

/** A block of a piece being laid, in blocks from its corner. */
interface Cell {
  x: number;
  y: number;
  rgb: number;
}

/** A piece in motion, drawn as its own layer above the scene until it lands. */
interface Layer extends Motion {
  id: string;
  /** Absent for a piece being laid block by block. */
  image: SkImage | null;
  /** When it lands, on the clock. */
  end: number;
  /** Part of her build: a tap ends it. */
  build?: true;
  /** Laid block by block: what stays, what lands and when (ms after start), and the old drawing until then. */
  lay?: { kept: Cell[]; laid: (Cell & { at: number })[]; old?: SkImage };
  /** Where it rests (add, redraw) or starts (remove, move), in blocks. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export function useCanvasEffects(
  pieces: readonly CanvasPiece[],
  pack: StylePack,
  builder: ReturnType<typeof makeSceneBuilder>,
  clock: SharedValue<number>,
  reduced: boolean,
  lighting: boolean,
  drag: BlockCanvasProps['drag'],
  lifting: boolean,
  motion?: SceneMotion,
  build?: CanvasBuild,
  texts: readonly { node: string; text: string }[] = [],
) {
  const actorBuilder = useMemo(
    () => (lighting ? makeSceneBuilder(materialPack(pack), true, true) : builder),
    [lighting, builder, pack],
  );

  const [layers, setLayers] = useState<Layer[]>([]);
  const [textMotions, setTextMotions] = useState<ReadonlyMap<string, Motion>>(() => new Map());
  const prev = useRef<{ pieces: readonly CanvasPiece[]; motion?: SceneMotion; texts: ReadonlyMap<string, string> } | null>(null);
  const shownWith = useRef<CanvasBuild | undefined>(undefined);
  const particles = useSharedValue<Particle[]>([]);
  const seed = useRef(1);
  const [effectActive, setEffectActive] = useState(false);
  const effectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(effectTimer.current), []);
  // Each layer and text motion ends by its own timer, so a change during another's transition joins it.
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const textEnds = useRef(new Map<string, number>());
  /** When the build playing (or queued) ends, on the clock. */
  const buildEnd = useRef(0);
  const later = useCallback((ms: number, f: () => void) => {
    const t = setTimeout(() => {
      timers.current.delete(t);
      f();
    }, Math.max(0, ms));
    timers.current.add(t);
  }, []);
  useEffect(() => {
    const all = timers.current;
    return () => {
      for (const t of all) clearTimeout(t);
    };
  }, []);

  /** One tap ends her build, and any queued behind it: the page shows the newest version (§5.10.1). */
  const finish = useCallback(() => {
    for (const t of timers.current) clearTimeout(t);
    timers.current.clear();
    textEnds.current.clear();
    buildEnd.current = 0;
    build?.focus(null);
    setLayers([]);
    setTextMotions(new Map());
  }, [build]);
  useEffect(() => build?.onFinish(finish), [build, finish]);

  const emit = useCallback(
    (add: Particle[]) => {
      if (reduced || !add.length) return;
      const now = clock.get();
      const active = addParticles(particles.get(), add, now);
      particles.set(active);
      setEffectActive(true);
      clearTimeout(effectTimer.current);
      effectTimer.current = setTimeout(
        () => setEffectActive(false),
        Math.max(0, ...active.map((p) => p.born + p.life - now)) + 50,
      );
    },
    [reduced, particles, clock],
  );

  const restRaster = useCallback(
    (p: Piece) => builder.raster(p, { at: 0, phase: 0, ripple: 0, frames: {} }),
    [builder],
  );

  /** The piece alone, composited with its own shadows, as one image. */
  const pieceImage = useCallback(
    (p: Piece) => {
      const ras = actorBuilder.raster(p, { at: 0, phase: 0, ripple: 0, frames: {} });
      if (lighting) {
        const bytes = new Uint8Array(ras.w * ras.h * 4);
        const colour = ras.cells.map((c, i) => {
          if (!c) return null;
          const n = parseInt(c.colour.slice(1), 16);
          bytes.set([n >> 16, (n >> 8) & 255, n & 255, 255], 4 * i);
          return c.colour;
        });
        return {
          image: ras.w && ras.h ? makeImage({ w: ras.w, h: ras.h, bytes }) : null,
          scene: { colour },
          ras,
        };
      }
      const scene = composite([{ raster: ras, x: -ras.offset.x, y: -ras.offset.y }], ras.w, ras.h, pack);
      const [tile] = sceneTiles(scene, Math.max(ras.w, ras.h, 1));
      return { image: tile ? makeImage(tile) : null, scene, ras };
    },
    [actorBuilder, lighting, pack],
  );

  useEffect(() => {
    if (lifting) return;
    // A page shown again (it was covered) starts from what was last shown, like a page opened.
    const appeared = !!build && shownWith.current !== build;
    shownWith.current = build;
    const previous = appeared ? null : prev.current;
    const wording = new Map(texts.map((f) => [f.node, f.text]));
    prev.current = { pieces, motion, texts: wording };
    // Words that changed: her build shows them at their step.
    const reworded = previous ? [...wording].filter(([node, text]) => previous.texts.get(node) !== text).map(([node]) => node) : [];
    const boxes = (list: readonly CanvasPiece[]) => list.map((p) => boxOf(p, restRaster(p)));
    const nodeOf = (p: CanvasPiece) => p.node ?? p.id;
    // Her build waiting for this page (§5.10.1): on first showing, from the page as last shown.
    let before: readonly CanvasPiece[];
    let taken: ReturnType<CanvasBuild['peek']>;
    if (!previous) {
      const waiting = build?.peek();
      const last = build?.lastShown() as readonly CanvasPiece[] | undefined;
      build?.shown(pieces);
      if (!waiting) return;
      build!.take();
      if (reduced) return;
      taken = waiting;
      before = waiting.fresh ? [] : last ?? pieces.filter((p) => !waiting.ranks.has(docId(nodeOf(p))));
    } else {
      before = previous.pieces;
      build?.shown(pieces);
    }
    const changes = diffPieces(boxes(before), boxes(pieces));
    if (drag) {
      for (let i = changes.length - 1; i >= 0; i--)
        if (
          changes[i].kind === 'move' &&
          (changes[i].id === drag.id || drag.companions?.includes(changes[i].id))
        )
          changes.splice(i, 1);
    }
    const byId = new Map([...before, ...pieces].map((p) => [p.id, p]));
    const rankIn = (ranks: ReadonlyMap<string, number>, id: string) => {
      for (let n: string | undefined = byId.has(id) ? nodeOf(byId.get(id)!) : id; n; n = build?.parentOf(n)) {
        const r = ranks.get(docId(n));
        if (r !== undefined) return r;
      }
      return undefined;
    };
    if (!taken && previous) {
      // Her change reaches the page with the first picture that shows a node of it.
      const waiting = build?.peek();
      if (waiting && [...changes.map((c) => c.id), ...reworded].some((id) => rankIn(waiting.ranks, id) !== undefined)) {
        build!.take();
        if (!reduced) taken = waiting;
      }
    }
    const groupChanges = previous?.motion && motion
      ? diffPieces(previous.motion.boxes, motion.boxes) : [...changes];
    const returning = previous?.motion && motion
      ? addFollowerMoves(groupChanges, previous.motion.boxes, motion.boxes, motion.links) : new Set<string>();
    if (drag) {
      for (let index = groupChanges.length - 1; index >= 0; index--) {
        if (groupChanges[index].id === drag.id || drag.companions?.includes(groupChanges[index].id))
          groupChanges.splice(index, 1);
      }
    }
    const now = clock.value;

    // The build's plan: which pieces are laid block by block, and when each step starts.
    const beforeHashes = new Set(before.map((p) => p.hash));
    const lays = new Map<string, { plan: ReturnType<typeof layPlan>; after: ReturnType<typeof pieceImage>; before?: ReturnType<typeof pieceImage> }>();
    let startOf = (_id: string) => now;
    let row = 0;
    if (taken) {
      const ranks = taken.ranks;
      for (const c of changes) {
        const art = c.kind === 'redraw' || (c.kind === 'add' && !beforeHashes.has(c.to.art)) ||
          (c.kind === 'move' && c.from.art !== c.to.art);
        if (!art) continue;
        const after = pieceImage(byId.get(c.id)!);
        const old = c.kind === 'add' ? undefined : pieceImage(before.find((p) => p.id === c.id)!);
        const plan = layPlan(after.scene.colour, after.ras.w, after.ras.h,
          old && { cells: old.scene.colour, w: old.ras.w, h: old.ras.h }, !!build?.columns(nodeOf(byId.get(c.id)!)));
        lays.set(c.id, { plan, after, before: old });
      }
      const own = [...changes.map((c) => c.id), ...groupChanges.map((c) => c.id), ...reworded].map((id) => rankIn(ranks, id));
      const known = own.filter((r): r is number => r !== undefined);
      const lastRank = known.length ? Math.max(...known) : 0;
      const timing = buildTiming(known.length ? known : [0], Math.max(0, ...[...lays.values()].map((l) => l.plan.sweeps)));
      const queued = Math.max(0, buildEnd.current - now);
      row = timing.row;
      startOf = (id) => now + queued + timing.start.get(rankIn(ranks, id) ?? lastRank)!;
      buildEnd.current = now + queued + timing.end + (lays.size ? TIMING.hop : 0);
    }

    const poses = new Map<string, Motion>();
    for (const change of groupChanges) {
      if (change.kind === 'redraw') continue;
      const from = 'from' in change ? change.from : change.to;
      const to = 'to' in change ? change.to : change.from;
      const returns = returning.has(change.id);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      poses.set(change.id, { change: change.kind, start: startOf(change.id), dx, dy,
        fromX: returns ? 0 : -dx, fromY: returns ? 0 : -dy, returning: returns });
    }
    if (taken)
      for (const node of reworded)
        if (!poses.has(node) && rankIn(taken.ranks, node) !== undefined)
          poses.set(node, { change: 'add', start: startOf(node), dx: 0, dy: 0, fromX: 0, fromY: 0, returning: false });
    const moved = new Set(changes.filter(c => c.kind === 'move').map(c => c.id));
    const beforeById = new Map(before.map(p => [p.id, p]));
    for (const piece of pieces) {
      const pose = poses.get(nodeOf(piece));
      if (!pose?.returning || !beforeById.has(piece.id) || moved.has(piece.id)) continue;
      const box = boxOf(piece, restRaster(piece));
      changes.push({ kind: 'move', id: piece.id, from: box,
        to: { ...box, x: box.x + pose.dx, y: box.y + pose.dy } });
    }
    if (!changes.length && !poses.size) return;
    const next: Layer[] = [];
    const t = pack.transitions;
    const plain = now + MAX_TRANSITION_MS;
    for (const c of changes) {
      const piece =
        c.kind === 'remove'
          ? before.find((p) => p.id === c.id)!
          : (pieces.find((p) => p.id === c.id) ?? byId.get(c.id)!);
      const lay = lays.get(c.id);
      const start = startOf(c.id);
      // A moved and redrawn piece hops in its old drawing, then is redrawn where it lands.
      const { image, scene, ras } = lay?.before && c.kind === 'move' ? lay.before : pieceImage(piece);
      const from = 'from' in c ? c.from : c.to;
      const to = 'to' in c ? c.to : c.from;
      const ox = ras.offset.x;
      const oy = ras.offset.y;
      const s = seed.current++;
      if (lay) {
        const laidAt = start + (c.kind === 'move' ? TIMING.hop : 0);
        if (c.kind === 'move' && image)
          next.push({ id: c.id, change: 'move', image, x: from.x + ox, y: from.y + oy, w: ras.w, h: ras.h,
            dx: to.x - from.x, dy: to.y - from.y, start, end: laidAt, fromX: 0, fromY: 0, returning: false });
        const a = lay.after;
        const ax = to.x + a.ras.offset.x;
        const ay = to.y + a.ras.offset.y;
        const rgb = (i: number) => parseInt(a.scene.colour[i]!.slice(1), 16);
        const cell = (i: number) => ({ x: i % a.ras.w, y: Math.floor(i / a.ras.w), rgb: rgb(i) });
        const sweep = Math.min(BUILD.art, row * lay.plan.sweeps);
        next.push({
          id: c.id, change: c.kind === 'add' ? 'add' : 'redraw', image: null, x: ax, y: ay, w: a.ras.w, h: a.ras.h,
          dx: 0, dy: 0, start: laidAt, end: laidAt + sweep + LAY_POP_MS, fromX: 0, fromY: 0, returning: false, build: true,
          lay: {
            kept: lay.plan.keep.map(cell),
            laid: lay.plan.lay.map((l) => ({ ...cell(l.i), at: Math.min(BUILD.art, l.at * row) })),
            old: c.kind === 'redraw' ? lay.before?.image ?? undefined : undefined,
          },
        });
        // The blocks that go burst into smoke as the new ones start to land.
        const old = lay.before;
        if (old && lay.plan.gone.length) {
          const bx = (c.kind === 'move' ? to.x : from.x) + old.ras.offset.x;
          const by = (c.kind === 'move' ? to.y : from.y) + old.ras.offset.y;
          emit(spawn(pack, { type: t.remove, now: laidAt, seed: s, at: lay.plan.gone.map((i) => ({
            x: bx + (i % old.ras.w), y: by + Math.floor(i / old.ras.w), rgb: parseInt(old.scene.colour[i]!.slice(1), 16) })) }));
        }
        continue;
      }
      const span = c.kind === 'remove' ? TIMING.squash : c.kind === 'move' ? TIMING.hop : TIMING.pop;
      if (image && c.kind !== 'redraw')
        next.push({
          id: c.id,
          change: c.kind,
          image,
          x: from.x + ox,
          y: from.y + oy,
          w: ras.w,
          h: ras.h,
          dx: to.x - from.x,
          dy: to.y - from.y,
          start,
          end: taken ? start + span : plain,
          fromX: 0,
          fromY: 0,
          returning: returning.has(nodeOf(piece)),
          ...(taken && { build: true as const }),
        });
      if (c.kind === 'remove') {
        // the piece bursts into its own blocks once the squash ends
        const blocks: { x: number; y: number; rgb: number }[] = [];
        scene.colour.forEach(
          (col, i) =>
            col &&
            blocks.push({
              x: from.x + ox + (i % ras.w),
              y: from.y + oy + Math.floor(i / ras.w),
              rgb: parseInt(col.slice(1), 16),
            }),
        );
        emit(spawn(pack, { type: t.remove, at: blocks, now: start + TIMING.squash, seed: s }));
      } else if (c.kind === 'add') {
        emit(
          spawn(pack, {
            type: t.add,
            at: { x: to.x + ox + ras.w / 2, y: to.y + oy + ras.h / 2 },
            now: start + TIMING.pop * 0.5,
            seed: s,
          }),
        );
      } else if (c.kind === 'move') {
        emit(
          spawn(pack, {
            type: t.move,
            at: { x: to.x + ox + ras.w / 2, y: to.y + oy + ras.h - 1 },
            now: start + TIMING.hop,
            seed: s,
          }),
        );
      } else {
        emit(
          spawn(pack, {
            type: t.redraw,
            at: { x: to.x + ox + ras.w / 2, y: to.y + oy + ras.h / 2 },
            now: start,
            seed: s,
          }),
        );
      }
    }
    // Her body follows the build: to each step's first piece as the step starts, and home at the end.
    if (taken && build) {
      const steps = new Map<number, { x: number; y: number; w: number; h: number }>();
      for (const c of changes) {
        const box = 'to' in c ? c.to : c.from;
        const at = startOf(c.id);
        if (!steps.has(at)) steps.set(at, { x: box.x, y: box.y, w: box.w, h: box.h });
      }
      for (const [at, box] of steps) later(at - now, () => build.focus(box));
      const end = buildEnd.current;
      later(end - now, () => {
        if (buildEnd.current === end) build.focus(null);
      });
    }
    // A change during another's transition joins it; a piece it changes again starts over.
    const ids = new Set(changes.map((c) => c.id));
    setLayers((old) => [...old.filter((l) => !ids.has(l.id) && l.end > now), ...next]);
    for (const layer of next) later(layer.end - now, () => setLayers((old) => old.filter((l) => l !== layer)));
    for (const [id, pose] of poses) {
      const end = taken ? pose.start + (pose.change === 'move' ? TIMING.hop : TIMING.pop) : plain;
      textEnds.current.set(id, end);
      later(end - now, () => {
        if (textEnds.current.get(id) !== end) return;
        textEnds.current.delete(id);
        setTextMotions((old) => {
          if (old.get(id) !== pose) return old;
          const m = new Map(old);
          m.delete(id);
          return m;
        });
      });
    }
    setTextMotions((old) => {
      const m = new Map([...old].filter(([id]) => !poses.has(id) && (textEnds.current.get(id) ?? 0) > now));
      for (const [id, pose] of poses) m.set(id, pose);
      return m;
    });
  }, [pieces, pack, clock, emit, pieceImage, restRaster, drag, lifting, motion, build, reduced, later, texts]);

  // Pieces in motion stay out of the scene until they land on the grid. Under
  // reduced motion a moved piece is already at its new cell while its old
  // place fades out. A piece being laid or redrawn by her build is drawn by its layer.
  const moving = useMemo(
    () =>
      new Set(layers.filter((l) => l.lay || l.change === 'add' || (l.change === 'move' && !reduced)).map((l) => l.id)),
    [layers, reduced],
  );
  const resting = useMemo(
    () => (moving.size ? pieces.filter((p) => !moving.has(p.id)) : pieces),
    [pieces, moving],
  );
  const building = layers.some((l) => l.build);

  return { layers, textMotions, moving, resting, emit, seed, particles, effectActive, building, finish };
}

/** Only mounted while an effect is alive. An idle page has no particle mapper. */
export function Particles({
  particles,
  origins,
  motions,
  clock,
  tick,
  B,
  r,
  scenes,
  sky,
  shaderPack,
}: {
  particles: SharedValue<Particle[]>;
  origins?: SceneMotion['effectOrigins'];
  motions: Record<string, Motion>;
  clock: SharedValue<number>;
  tick: SharedValue<number>;
  B: number;
  r: number;
  scenes?: ShaderScene[];
  sky: ReturnType<typeof skyAt>;
  shaderPack: ShaderPack;
}) {
  const particlePicture = useDerivedValue(() => {
    const now = clock.value;
    const list = particles.value;
    const particleScene = scenes?.[tick.value];
    return createPicture((canvas) => {
      const paint = Skia.Paint();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const at = particleAt(p, now);
        if (!at) continue;
        const size = Math.max(1, Math.round(B * r * at.size)) / r;
        // aligned to physical pixels, so a block in motion stays crisp
        const anchor = p.anchor;
        const origin = anchor && origins?.[anchor.id];
        const motion = anchor && motions[anchor.id];
        const offset = motion?.change === 'move' ? offsetAt(motion, now) : { x: 0, y: 0 };
        const bx = at.x + (origin && anchor ? origin.x - anchor.x + offset.x : 0);
        const by = at.y + (origin && anchor ? origin.y - anchor.y + offset.y : 0);
        const x = Math.round((bx * B - size / 2) * r) / r;
        const y = Math.round((by * B - size / 2) * r) / r;
        let colour = p.rgb;
        if (particleScene) {
          const source = '#' + colour.toString(16).padStart(6, '0');
          colour = parseInt(
            tinted(
              source,
              centreLighting(particleScene, shaderPack, sky, bx, by),
              1,
              shaderPack.grade.shoulder,
            ).slice(1),
            16,
          );
        }
        paint.setColor(
          Float32Array.of(((colour >> 16) & 255) / 255, ((colour >> 8) & 255) / 255, (colour & 255) / 255, 1),
        );
        canvas.drawRect(Skia.XYWHRect(x, y, size, size), paint);
      }
      paint.dispose();
    });
  });

  return <Picture picture={particlePicture} />;
}

export function MovingLayer({
  layer: l,
  clock,
  B,
  r,
  reduced,
  scenes,
  tick,
  sky,
  shaderPack,
}: {
  layer: Layer;
  clock: SharedValue<number>;
  B: number;
  r: number;
  reduced: boolean;
  scenes?: ShaderScene[];
  tick?: SharedValue<number>;
  sky?: ReturnType<typeof skyAt>;
  shaderPack?: ShaderPack;
}) {
  // Reanimated subscribes to shared values captured by the mapper. An
  // actor at a fixed centre only needs another colour when its scene changes.
  const tintClock = scenes && l.change === 'move' && !reduced ? clock : undefined;
  const tintTick = scenes && scenes.length > 1 ? tick : undefined;
  const matrix = useDerivedValue(() => {
    const scene = scenes?.[tintTick?.value ?? 0];
    const offset = tintClock ? offsetAt(l, tintClock.value) : { x: 0, y: 0 };
    const c =
      scene && sky && shaderPack
        ? centreLighting(scene, shaderPack, sky, l.x + l.w / 2 + offset.x, l.y + l.h / 2 + offset.y)
        : [1, 1, 1];
    return [c[0], 0, 0, 0, 0, 0, c[1], 0, 0, 0, 0, 0, c[2], 0, 0, 0, 0, 0, 1, 0];
  });
  const px = (v: number) => {
    'worklet';
    return Math.round(v * r) / r;
  };
  const cx = (l.x + l.w / 2) * B;
  const cy = (l.y + l.h / 2) * B;
  const transform = useDerivedValue(() => {
    const age = clock.value - l.start;
    if (reduced) return [];
    if (l.change === 'add') {
      const s = popScale(age / TIMING.pop);
      return [{ translateX: cx }, { translateY: cy }, { scale: s }, { translateX: -cx }, { translateY: -cy }];
    }
    if (l.change === 'remove') {
      const q = squash(age / TIMING.squash);
      const bottom = (l.y + l.h) * B;
      return [
        { translateX: cx },
        { translateY: bottom },
        { scaleX: q.sx },
        { scaleY: q.sy },
        { translateX: -cx },
        { translateY: -bottom },
      ];
    }
    const o = offsetAt(l, clock.value);
    return [{ translateX: px(o.x * B) }, { translateY: px(o.y * B) }];
  });
  const opacity = useDerivedValue(() => {
    const age = clock.value - l.start;
    if (reduced) {
      // cross-fade: in for additions, out for removals and the old place of a move
      const p = Math.min(1, age / TIMING.fade);
      return l.change === 'add' ? p : 1 - p;
    }
    return l.change === 'remove' && age >= TIMING.squash ? 0 : 1;
  });
  return (
    <Group
      transform={transform}
      opacity={opacity}
      layer={
        scenes ? (
          <Paint>
            <ColorMatrix matrix={matrix} />
          </Paint>
        ) : undefined
      }
    >
      <Image
        image={l.image}
        x={l.x * B}
        y={l.y * B}
        width={l.w * B}
        height={l.h * B}
        fit="fill"
        sampling={NEAREST}
      />
    </Group>
  );
}

/**
 * A piece of her build laid block by block (design_block_world §5.10.1):
 * the old drawing until its step, then the blocks it keeps, and each new
 * block popping in as the sweep reaches it.
 */
export function LayLayer({
  layer: l,
  clock,
  B,
  r,
  scenes,
  tick,
  sky,
  shaderPack,
}: {
  layer: Layer;
  clock: SharedValue<number>;
  B: number;
  r: number;
  scenes?: ShaderScene[];
  tick?: SharedValue<number>;
  sky?: ReturnType<typeof skyAt>;
  shaderPack?: ShaderPack;
}) {
  const lay = l.lay!;
  const tintTick = scenes && scenes.length > 1 ? tick : undefined;
  const matrix = useDerivedValue(() => {
    const scene = scenes?.[tintTick?.value ?? 0];
    const c = scene && sky && shaderPack ? centreLighting(scene, shaderPack, sky, l.x + l.w / 2, l.y + l.h / 2) : [1, 1, 1];
    return [c[0], 0, 0, 0, 0, 0, c[1], 0, 0, 0, 0, 0, c[2], 0, 0, 0, 0, 0, 1, 0];
  });
  const picture = useDerivedValue(() => {
    const age = clock.value - l.start;
    return createPicture((canvas) => {
      if (age < 0) return;
      const paint = Skia.Paint();
      const draw = (c: Cell, scale: number) => {
        const size = Math.max(1, Math.round(B * r * scale)) / r;
        const x = Math.round(((l.x + c.x + 0.5) * B - size / 2) * r) / r;
        const y = Math.round(((l.y + c.y + 0.5) * B - size / 2) * r) / r;
        paint.setColor(Float32Array.of(((c.rgb >> 16) & 255) / 255, ((c.rgb >> 8) & 255) / 255, (c.rgb & 255) / 255, 1));
        canvas.drawRect(Skia.XYWHRect(x, y, size, size), paint);
      };
      for (let i = 0; i < lay.kept.length; i++) draw(lay.kept[i], 1);
      for (let i = 0; i < lay.laid.length; i++) {
        const c = lay.laid[i];
        const a = age - c.at;
        if (a > 0) draw(c, popScale(a / LAY_POP_MS));
      }
      paint.dispose();
    });
  });
  const oldOpacity = useDerivedValue(() => (clock.value < l.start ? 1 : 0));
  return (
    <Group layer={scenes ? <Paint><ColorMatrix matrix={matrix} /></Paint> : undefined}>
      {lay.old && (
        <Group opacity={oldOpacity}>
          <Image image={lay.old} x={l.x * B} y={l.y * B} width={l.w * B} height={l.h * B} fit="fill" sampling={NEAREST} />
        </Group>
      )}
      <Picture picture={picture} />
    </Group>
  );
}
