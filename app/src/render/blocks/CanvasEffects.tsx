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

/** A piece in motion, drawn as its own layer above the scene until it lands. */
interface Layer extends Motion {
  id: string;
  image: SkImage;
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
) {
  const actorBuilder = useMemo(
    () => (lighting ? makeSceneBuilder(materialPack(pack), true, true) : builder),
    [lighting, builder, pack],
  );

  const [layers, setLayers] = useState<Layer[]>([]);
  const [textMotions, setTextMotions] = useState<ReadonlyMap<string, Motion>>(() => new Map());
  const prev = useRef<{ pieces: readonly CanvasPiece[]; motion?: SceneMotion } | null>(null);
  const particles = useSharedValue<Particle[]>([]);
  const seed = useRef(1);
  const [effectActive, setEffectActive] = useState(false);
  const effectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(effectTimer.current), []);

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
    const previous = prev.current;
    prev.current = { pieces, motion };
    if (!previous) return;
    const before = previous.pieces;
    const boxes = (list: readonly CanvasPiece[]) => list.map((p) => boxOf(p, restRaster(p)));
    const changes = diffPieces(boxes(before), boxes(pieces));
    if (drag) {
      for (let i = changes.length - 1; i >= 0; i--)
        if (
          changes[i].kind === 'move' &&
          (changes[i].id === drag.id || drag.companions?.includes(changes[i].id))
        )
          changes.splice(i, 1);
    }
    const groupChanges = previous.motion && motion
      ? diffPieces(previous.motion.boxes, motion.boxes) : [...changes];
    const returning = previous.motion && motion
      ? addFollowerMoves(groupChanges, previous.motion.boxes, motion.boxes, motion.links) : new Set<string>();
    if (drag) {
      for (let index = groupChanges.length - 1; index >= 0; index--) {
        if (groupChanges[index].id === drag.id || drag.companions?.includes(groupChanges[index].id))
          groupChanges.splice(index, 1);
      }
    }
    const now = clock.value;
    const poses = new Map<string, Motion>();
    for (const change of groupChanges) {
      if (change.kind === 'redraw') continue;
      const from = 'from' in change ? change.from : change.to;
      const to = 'to' in change ? change.to : change.from;
      const returns = returning.has(change.id);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      poses.set(change.id, { change: change.kind, start: now, dx, dy,
        fromX: returns ? 0 : -dx, fromY: returns ? 0 : -dy, returning: returns });
    }
    const moved = new Set(changes.filter(c => c.kind === 'move').map(c => c.id));
    const beforeById = new Map(before.map(p => [p.id, p]));
    for (const piece of pieces) {
      const pose = poses.get(piece.node ?? piece.id);
      if (!pose?.returning || !beforeById.has(piece.id) || moved.has(piece.id)) continue;
      const box = boxOf(piece, restRaster(piece));
      changes.push({ kind: 'move', id: piece.id, from: box,
        to: { ...box, x: box.x + pose.dx, y: box.y + pose.dy } });
    }
    if (!changes.length && !poses.size) {
      setLayers((old) => (old.length ? [] : old));
      setTextMotions(old => old.size ? new Map() : old);
      return;
    }
    const byId = new Map([...before, ...pieces].map((p) => [p.id, p]));
    const next: Layer[] = [];
    const t = pack.transitions;
    for (const c of changes) {
      const piece =
        c.kind === 'remove'
          ? before.find((p) => p.id === c.id)!
          : (pieces.find((p) => p.id === c.id) ?? byId.get(c.id)!);
      const { image, scene, ras } = pieceImage(piece);
      const from = 'from' in c ? c.from : c.to;
      const to = 'to' in c ? c.to : c.from;
      const ox = ras.offset.x;
      const oy = ras.offset.y;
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
          start: now,
          fromX: 0,
          fromY: 0,
          returning: returning.has(piece.node ?? piece.id),
        });
      const s = seed.current++;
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
        emit(spawn(pack, { type: t.remove, at: blocks, now: now + TIMING.squash, seed: s }));
      } else if (c.kind === 'add') {
        emit(
          spawn(pack, {
            type: t.add,
            at: { x: to.x + ox + ras.w / 2, y: to.y + oy + ras.h / 2 },
            now: now + TIMING.pop * 0.5,
            seed: s,
          }),
        );
      } else if (c.kind === 'move') {
        emit(
          spawn(pack, {
            type: t.move,
            at: { x: to.x + ox + ras.w / 2, y: to.y + oy + ras.h - 1 },
            now: now + TIMING.hop,
            seed: s,
          }),
        );
      } else {
        emit(
          spawn(pack, {
            type: t.redraw,
            at: { x: to.x + ox + ras.w / 2, y: to.y + oy + ras.h / 2 },
            now,
            seed: s,
          }),
        );
      }
    }
    // A change that arrives during a transition finishes the earlier one at once.
    setLayers(next);
    setTextMotions(poses);
    const done = setTimeout(() => { setLayers([]); setTextMotions(new Map()); }, MAX_TRANSITION_MS);
    return () => clearTimeout(done);
  }, [pieces, pack, clock, emit, pieceImage, restRaster, drag, lifting, motion]);

  // Pieces in motion stay out of the scene until they land on the grid. Under
  // reduced motion a moved piece is already at its new cell while its old
  // place fades out.
  const moving = useMemo(
    () =>
      new Set(layers.filter((l) => l.change === 'add' || (l.change === 'move' && !reduced)).map((l) => l.id)),
    [layers, reduced],
  );
  const resting = useMemo(
    () => (moving.size ? pieces.filter((p) => !moving.has(p.id)) : pieces),
    [pieces, moving],
  );

  return { layers, textMotions, moving, resting, emit, seed, particles, effectActive };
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
