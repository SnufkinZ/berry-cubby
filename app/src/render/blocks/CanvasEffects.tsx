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
  hop,
  popScale,
  squash,
  TIMING,
  type Change,
  type PieceBox,
} from '../../blocks/transitions';
import type { ShaderPack, StylePack } from '../../blocks/types';
import type { BlockCanvasProps, CanvasPiece } from './BlockCanvas';
import { makeImage } from './CanvasTiles';

const NEAREST = { filter: FilterMode.Nearest, mipmap: MipmapMode.None } as const;

const boxOf = (p: CanvasPiece, r: { w: number; h: number }): PieceBox => ({
  id: p.id,
  art: p.hash,
  x: p.x,
  y: p.y,
  layoutY: p.layoutY,
  w: r.w,
  h: r.h,
});

/** A piece in motion, drawn as its own layer above the scene until it lands. */
interface Layer {
  id: string;
  change: Change['kind'];
  image: SkImage;
  /** Where it rests (add, redraw) or starts (remove, move), in blocks. */
  x: number;
  y: number;
  w: number;
  h: number;
  dx: number;
  dy: number;
  start: number;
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
) {
  const actorBuilder = useMemo(
    () => (lighting ? makeSceneBuilder(materialPack(pack), true) : builder),
    [lighting, builder, pack],
  );

  const [layers, setLayers] = useState<Layer[]>([]);
  const prev = useRef<readonly CanvasPiece[] | null>(null);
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
    const before = prev.current;
    prev.current = pieces;
    if (!before) return;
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
    if (!changes.length) {
      setLayers((old) => (old.length ? [] : old));
      return;
    }
    const now = clock.value;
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
    const done = setTimeout(() => setLayers([]), MAX_TRANSITION_MS);
    return () => clearTimeout(done);
  }, [pieces, pack, clock, emit, pieceImage, restRaster, drag, lifting]);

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

  return { layers, moving, resting, emit, seed, particles, effectActive };
}

/** Only mounted while an effect is alive. An idle page has no particle mapper. */
export function Particles({
  particles,
  clock,
  tick,
  B,
  r,
  scenes,
  sky,
  shaderPack,
}: {
  particles: SharedValue<Particle[]>;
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
        const x = Math.round((at.x * B - size / 2) * r) / r;
        const y = Math.round((at.y * B - size / 2) * r) / r;
        let colour = p.rgb;
        if (particleScene) {
          const source = '#' + colour.toString(16).padStart(6, '0');
          colour = parseInt(
            tinted(
              source,
              centreLighting(particleScene, shaderPack, sky, at.x, at.y),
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
    const offset = tintClock ? hop((tintClock.value - l.start) / TIMING.hop, l.dx, l.dy) : { x: 0, y: 0 };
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
    const o = hop(age / TIMING.hop, l.dx, l.dy);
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
