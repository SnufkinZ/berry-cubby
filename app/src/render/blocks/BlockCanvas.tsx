/**
 * The block canvas (docs/ui/design_block_world.md §5, ADR-0005). It draws a
 * page of placed art with Skia:
 * - the composited scene as 32×32 tiles of one pixel per block, scaled with
 *   nearest sampling, so every block stays one crisp colour;
 * - palette cycling, frames and ripples by stepping through precomputed
 *   tiles on the UI thread (§5.4); JS never steps them;
 * - transitions for every tree change (§5.10): pieces pop in, squash into a
 *   puff, hop to a new cell, or sparkle when redrawn, then land on the grid;
 * - particles of whole blocks that move smoothly, aligned to physical pixels;
 * - text frames as real text above the art (§4.8), with long-press reveal;
 * - taps in block coordinates by the hit priority of §5.5.
 */
import {
  AlphaType,
  Canvas,
  ColorType,
  createPicture,
  FilterMode,
  Group,
  Image,
  MipmapMode,
  Picture,
  Skia,
  useClock,
  type SkImage,
  type SkPicture,
} from '@shopify/react-native-skia';
import { Fragment, type ReactNode, forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { StyleSheet, PixelRatio, Text, View, type GestureResponderEvent, type TextStyle } from 'react-native';
import { useDerivedValue, useReducedMotion, useSharedValue, type SharedValue } from 'react-native-reanimated';

import { addParticles, MAX_TRANSITION_MS, particleAt, spawn, type Particle, type Play } from '../../blocks/effects';
import { blockPx, minHitBlocks } from '../../blocks/grid';
import { coverCells, hitAt, localBlock, revealAt, revealLook, type HitPiece, type PieceKind, type TextBox } from '../../blocks/hit';
import { makeSceneBuilder, playback, sceneTiles, tickAt, TILE, type Piece, type Playback, type TileData, type Tick } from '../../blocks/playback';
import { composite } from '../../blocks/stageB';
import { diffPieces, hop, popScale, squash, TIMING, type Change, type PieceBox } from '../../blocks/transitions';
import type { RGB, StylePack } from '../../blocks/types';

export interface CanvasPiece extends Piece {
  kind?: PieceKind;
}

export interface TextFrame {
  /** The node the frame belongs to (its art is the sign it sits on). */
  node: string;
  text: string;
  /** In page blocks. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** A pack text colour name. */
  colour: string;
  size?: number;
  font?: 'short' | 'long';
  weight?: TextStyle['fontWeight'];
}

export interface BlockCanvasHandle {
  /** Plays an official effect at a page cell (the `effect` node, §5.10). */
  play(type: string, at: { x: number; y: number }, opts?: Pick<Play, 'blocks' | 'count' | 'direction'>): void;
}

export interface BlockCanvasProps {
  pack: StylePack;
  /** The page size in blocks. */
  w: number;
  h: number;
  pieces: readonly CanvasPiece[];
  texts?: readonly TextFrame[];
  onTap?: (id: string, at: { x: number; y: number; sheet?: number; block?: string }) => void;
}

/** Pack font names to the families the app loads (design/fonts.ts), for the reveal overlay. */
const LOADED_FAMILY: Record<string, string> = { Fredoka: 'Fredoka_600SemiBold', Nunito: 'Nunito_700Bold' };
const NEAREST = { filter: FilterMode.Nearest, mipmap: MipmapMode.None } as const;
const LONG_PRESS_MS = 500;
const REVEAL_HOLD_MS = 2000;
/** Movement beyond this many points cancels a press. */
const SLOP_PT = 8;

function makeImage(d: Pick<TileData, 'w' | 'h' | 'bytes'>): SkImage | null {
  return Skia.Image.MakeImage(
    { width: d.w, height: d.h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul },
    Skia.Data.fromBytes(d.bytes),
    d.w * 4,
  );
}

/**
 * Uploaded tiles by content key, shared by every canvas: a tile that looks
 * the same is uploaded once. Oldest entries go first beyond the cap.
 */
const TILE_IMAGES = new Map<string, SkImage | null>();
const TILE_IMAGE_CAP = 4096;
function tileImage(key: string, d: TileData): SkImage | null {
  let img = TILE_IMAGES.get(key);
  if (img === undefined) {
    img = makeImage(d);
    if (TILE_IMAGES.size >= TILE_IMAGE_CAP) TILE_IMAGES.delete(TILE_IMAGES.keys().next().value!);
  } else TILE_IMAGES.delete(key);
  TILE_IMAGES.set(key, img);
  return img;
}

const boxOf = (p: Piece, r: { w: number; h: number }): PieceBox => ({ id: p.id, art: p.hash, x: p.x, y: p.y, w: r.w, h: r.h });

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

export const BlockCanvas = forwardRef<BlockCanvasHandle, BlockCanvasProps>(function BlockCanvas(
  { pack, w, h, pieces, texts = [], onTap },
  ref,
) {
  const r = PixelRatio.get();
  const B = blockPx(r) / r; // points per block, a whole number of physical pixels
  const reduced = useReducedMotion();
  const clock = useClock();
  const builder = useMemo(() => makeSceneBuilder(pack), [pack]);

  // ------------------------------------------------------------ transitions
  const [layers, setLayers] = useState<Layer[]>([]);
  const prev = useRef<readonly CanvasPiece[] | null>(null);
  const particles = useSharedValue<Particle[]>([]);
  const seed = useRef(1);

  const emit = useCallback(
    (add: Particle[]) => {
      if (reduced || !add.length) return;
      particles.set(addParticles(particles.get(), add, clock.get()));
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
      const ras = restRaster(p);
      const scene = composite([{ raster: ras, x: -ras.offset.x, y: -ras.offset.y }], ras.w, ras.h, pack);
      const [tile] = sceneTiles(scene, Math.max(ras.w, ras.h, 1));
      return { image: tile ? makeImage(tile) : null, scene, ras };
    },
    [restRaster, pack],
  );

  useEffect(() => {
    const before = prev.current;
    prev.current = pieces;
    if (!before) return;
    const boxes = (list: readonly CanvasPiece[]) => list.map(p => boxOf(p, restRaster(p)));
    const changes = diffPieces(boxes(before), boxes(pieces));
    if (!changes.length) {
      setLayers([]);
      return;
    }
    const now = clock.value;
    const byId = new Map([...before, ...pieces].map(p => [p.id, p]));
    const next: Layer[] = [];
    const t = pack.transitions;
    for (const c of changes) {
      const piece = c.kind === 'remove' ? before.find(p => p.id === c.id)! : pieces.find(p => p.id === c.id) ?? byId.get(c.id)!;
      const { image, scene, ras } = pieceImage(piece);
      const from = 'from' in c ? c.from : c.to;
      const to = 'to' in c ? c.to : c.from;
      const ox = ras.offset.x;
      const oy = ras.offset.y;
      if (image && c.kind !== 'redraw')
        next.push({ id: c.id, change: c.kind, image, x: from.x + ox, y: from.y + oy, w: ras.w, h: ras.h, dx: to.x - from.x, dy: to.y - from.y, start: now });
      const s = seed.current++;
      if (c.kind === 'remove') {
        // the piece bursts into its own blocks once the squash ends
        const blocks: { x: number; y: number; rgb: number }[] = [];
        scene.colour.forEach((col, i) => col && blocks.push({ x: from.x + ox + (i % ras.w), y: from.y + oy + Math.floor(i / ras.w), rgb: parseInt(col.slice(1), 16) }));
        emit(spawn(pack, { type: t.remove, at: blocks, now: now + TIMING.squash, seed: s }));
      } else if (c.kind === 'add') {
        emit(spawn(pack, { type: t.add, at: { x: to.x + ox + ras.w / 2, y: to.y + oy + ras.h / 2 }, now: now + TIMING.pop * 0.5, seed: s }));
      } else if (c.kind === 'move') {
        emit(spawn(pack, { type: t.move, at: { x: to.x + ox + ras.w / 2, y: to.y + oy + ras.h - 1 }, now: now + TIMING.hop, seed: s }));
      } else {
        emit(spawn(pack, { type: t.redraw, at: { x: to.x + ox + ras.w / 2, y: to.y + oy + ras.h / 2 }, now, seed: s }));
      }
    }
    // A change that arrives during a transition finishes the earlier one at once.
    setLayers(next);
    const done = setTimeout(() => setLayers([]), MAX_TRANSITION_MS);
    return () => clearTimeout(done);
  }, [pieces, pack, clock, emit, pieceImage, restRaster]);

  // ------------------------------------------------------------ the scene
  // Pieces in motion stay out of the scene until they land on the grid. Under
  // reduced motion a moved piece is already at its new cell while its old
  // place fades out.
  const moving = useMemo(
    () => new Set(layers.filter(l => l.change === 'add' || (l.change === 'move' && !reduced)).map(l => l.id)),
    [layers, reduced],
  );
  const resting = useMemo(() => pieces.filter(p => !moving.has(p.id)), [pieces, moving]);
  const still = reduced;
  // The first frame at once; the full loop right after, so a page shows before it animates.
  const first = useMemo(() => playback(resting, pack, w, h, true, builder), [resting, pack, w, h, builder]);
  const [full, setFull] = useState<{ of: Playback; pb: Playback } | null>(null);
  useEffect(() => {
    if (still) return;
    const id = setTimeout(() => setFull({ of: first, pb: playback(resting, pack, w, h, false, builder) }), 0);
    return () => clearTimeout(id);
  }, [first, resting, pack, w, h, still, builder]);
  const pb = !still && full?.of === first ? full.pb : first;

  const tiles = useMemo(() => pb.tiles.map(t => ({ ...t, images: t.keys.map(k => tileImage(k, pb.data.get(k)!)) })), [pb]);

  // ------------------------------------------------------------ particles
  const particlePicture = useDerivedValue(() => {
    const now = clock.value;
    const list = particles.value;
    return createPicture(canvas => {
      const paint = Skia.Paint();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const at = particleAt(p, now);
        if (!at) continue;
        const size = Math.max(1, Math.round(B * r * at.size)) / r;
        // aligned to physical pixels, so a block in motion stays crisp
        const x = Math.round((at.x * B - size / 2) * r) / r;
        const y = Math.round((at.y * B - size / 2) * r) / r;
        paint.setColor(Float32Array.of(((p.rgb >> 16) & 255) / 255, ((p.rgb >> 8) & 255) / 255, (p.rgb & 255) / 255, 1));
        canvas.drawRect(Skia.XYWHRect(x, y, size, size), paint);
      }
    });
  });

  useImperativeHandle(
    ref,
    () => ({
      play(type, at, opts) {
        emit(spawn(pack, { type, at, now: clock.value, seed: seed.current++, ...opts }));
      },
    }),
    [emit, pack, clock],
  );

  // ------------------------------------------------------------ taps and reveal
  // A gesture samples the UI clock once. Transition input always uses the new tree.
  const hitsAt = (step: Tick) => pieces.map((p): HitPiece => ({
    id: p.id, kind: p.kind ?? 'art', x: p.x, y: p.y, raster: builder.raster(p, step),
  }));
  const currentHits = () => hitsAt(pb.steps[tickAt(pb.ticks, pb.loop, clock.get())]);
  const boxes: TextBox[] = useMemo(
    () =>
      texts.map(t => ({
        node: t.node,
        x: t.x,
        y: t.y,
        w: t.w,
        h: t.h,
        order: pieces.findIndex(p => p.id === t.node),
        colour: pack.text[t.colour] ?? Object.values(pack.text)[0],
      })),
    [texts, pieces, pack],
  );

  // Non-overlapping text shares one cover canvas. Interleave additional cover
  // canvases only when overlapping frames need different tree-order masks.
  const groups = useMemo(() => {
    const result: { indices: number[]; masks: number[][] }[] = [];
    const sorted = boxes.map((_, i) => i).sort((a, b) => boxes[a].order - boxes[b].order);
    for (const i of sorted) {
      const b = boxes[i];
      let group = result[result.length - 1];
      if (!group || group.indices.some(j => {
        const a = boxes[j];
        return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      })) {
        group = { indices: [], masks: [] };
        result.push(group);
      }
      group.indices.push(i);
    }
    const framed = pieces.filter(p => p.art.frames?.sheets.length);
    const geometry = new Map<string, number[][]>();
    for (const step of pb.steps) {
      const key = framed.map(p => (step.frames[p.id] ?? 0) % p.art.frames!.sheets.length).join(',');
      let masks = geometry.get(key);
      if (!masks) {
        // Cycle and ripple affect colour only. Keep tree indices even while
        // moving pieces are painted separately above the text.
        const hits = pieces.map(p => ({ id: p.id, kind: p.kind ?? 'art', x: p.x, y: p.y,
          raster: builder.raster(p, { ...step, phase: 0 }) }));
        masks = result.map(group => group.indices.flatMap(i => {
          const later = hits.slice(boxes[i].order + 1).filter(p => !moving.has(p.id));
          return coverCells({ ...boxes[i], order: -1 }, later, w, h);
        }));
        geometry.set(key, masks);
      }
      for (const [i, group] of result.entries()) group.masks.push(masks[i]);
      if (!framed.length) break;
    }
    return result;
  }, [boxes, pieces, builder, moving, pb.steps, w, h]);

  const ticks = pb.ticks;
  const loop = pb.loop;
  const tick = useDerivedValue(() => ticks.length > 1 ? tickAt(ticks, loop, clock.value) : 0);
  const livePicture = useDerivedValue(() => recordScene(tiles, tick.value, B));
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout>; long: boolean } | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toBlock = (e: GestureResponderEvent) => ({ x: Math.floor(e.nativeEvent.locationX / B), y: Math.floor(e.nativeEvent.locationY / B) });

  const onGrant = (e: GestureResponderEvent) => {
    const at = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY };
    const b = toBlock(e);
    const timer = setTimeout(() => {
      if (!press.current) return;
      press.current.long = true;
      const show = revealAt(boxes, currentHits(), b.x, b.y);
      if (show.length) {
        if (hideTimer.current) clearTimeout(hideTimer.current);
        setRevealed(new Set(show.map(s => `${s.node}|${s.x}|${s.y}`)));
      }
    }, LONG_PRESS_MS);
    press.current = { ...at, timer, long: false };
  };
  const onMove = (e: GestureResponderEvent) => {
    const p = press.current;
    if (p && !p.long && Math.hypot(e.nativeEvent.locationX - p.x, e.nativeEvent.locationY - p.y) > SLOP_PT) {
      clearTimeout(p.timer);
      press.current = null;
    }
  };
  const onRelease = (e: GestureResponderEvent) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    clearTimeout(p.timer);
    if (p.long) {
      // the reveal holds for 2 s after release, or ends at once under reduced motion
      hideTimer.current = setTimeout(() => setRevealed(new Set()), reduced ? 0 : REVEAL_HOLD_MS);
      return; // a long press never fires a tap
    }
    const b = toBlock(e);
    const hitPieces = currentHits();
    const slop: Record<string, number> = {};
    for (const p of hitPieces) if (p.kind === 'control' || p.kind === 'me')
      slop[p.id] = Math.max(0, Math.ceil((minHitBlocks(r) - Math.min(p.raster.w, p.raster.h)) / 2));
    const hit = hitAt(hitPieces, b.x, b.y, slop);
    if (hit) onTap?.(hit.id, localBlock(hit, b.x, b.y));
  };
  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (press.current) clearTimeout(press.current.timer);
  }, []);

  const font = (f: TextFrame['font']) => {
    const name = f === 'long' ? pack.fonts.long : pack.fonts.short;
    return LOADED_FAMILY[name] ?? name;
  };
  const beneath = (box: TextBox): RGB[] => {
    const out = new Set<RGB>();
    for (let y = Math.max(0, box.y); y < Math.min(h, box.y + box.h); y++)
      for (let x = Math.max(0, box.x); x < Math.min(w, box.x + box.w); x++) {
        const t = pb.tiles[Math.floor(y / TILE) * Math.ceil(w / TILE) + Math.floor(x / TILE)];
        for (const key of t.keys) {
          const d = pb.data.get(key)!;
          const offset = 4 * ((y - t.ty) * t.w + x - t.tx);
          if (d.bytes[offset + 3]) {
            const value = (d.bytes[offset] << 16) | (d.bytes[offset + 1] << 8) | d.bytes[offset + 2];
            out.add(('#' + value.toString(16).padStart(6, '0')) as RGB);
          }
        }
      }
    return [...out];
  };
  return (
    <View
      style={{ width: w * B, height: h * B }}
      onStartShouldSetResponder={() => true}
      onResponderGrant={onGrant}
      onResponderMove={onMove}
      onResponderRelease={onRelease}
      onResponderTerminate={() => {
        if (press.current) clearTimeout(press.current.timer);
        press.current = null;
        setRevealed(new Set());
      }}
    >
      <Canvas style={{ width: w * B, height: h * B }} pointerEvents="none">
        <Picture picture={livePicture} />
      </Canvas>
      {groups.map((group, n) => (
        <Fragment key={n}>
          {group.indices.map(i => {
            const t = texts[i], box = boxes[i];
            const key = `${t.node}|${t.x}|${t.y}`;
            const look = revealed.has(key) ? revealLook(pack, beneath(box)) : null;
            const style: TextStyle = { fontFamily: font(t.font), fontSize: t.size ?? 16,
              fontWeight: t.weight, color: box.colour, textAlign: 'center' };
            return (
              <View key={key} pointerEvents="none" style={{ position: 'absolute', left: t.x * B, top: t.y * B,
                width: t.w * B, height: t.h * B, justifyContent: 'center', overflow: 'hidden', backgroundColor: look?.plate }}>
                {look && (
                  <View aria-hidden accessible={false} importantForAccessibility="no-hide-descendants"
                    style={{ ...StyleSheet.absoluteFill, justifyContent: 'center' }}>
                    <Text style={[style, { color: look.outline, textShadowColor: look.outline, textShadowRadius: 8 }]}>{t.text}</Text>
                  </View>
                )}
                <Text android_hyphenationFrequency="normal" style={[style, look && { textShadowColor: look.outline, textShadowRadius: 2 }]}>{t.text}</Text>
              </View>
            );
          })}
          {n < groups.length - 1 && <CoverCanvas tiles={tiles} tick={tick} masks={group.masks} w={w} h={h} B={B} />}
        </Fragment>
      ))}
      <CoverCanvas tiles={tiles} tick={tick} masks={groups[groups.length - 1]?.masks ?? []} w={w} h={h} B={B}>
        {layers.map(l => <MovingLayer key={`${l.id}|${l.start}`} layer={l} clock={clock} B={B} r={r} reduced={reduced} />)}
        <Picture picture={particlePicture} />
      </CoverCanvas>
    </View>
  );
});

type TileImages = { tx: number; ty: number; w: number; h: number; images: (SkImage | null)[] }[];

function CoverCanvas({ tiles, tick, masks, w, h, B, children }: {
  tiles: TileImages; tick: SharedValue<number>; masks: number[][]; w: number; h: number; B: number; children?: ReactNode;
}) {
  const cols = Math.ceil(w / TILE);
  const picture = useDerivedValue(() => {
    const frame = tick.value;
    const cells = masks.length > 1 ? masks[frame] : masks[0];
    return createPicture(canvas => {
      if (!cells) return;
      for (const cell of cells) {
        const x = cell % w, y = Math.floor(cell / w);
        const t = tiles[Math.floor(y / TILE) * cols + Math.floor(x / TILE)];
        const img = t.images.length > 1 ? t.images[frame] : t.images[0];
        if (img) canvas.drawImageRectOptions(img, Skia.XYWHRect(x - t.tx, y - t.ty, 1, 1),
          Skia.XYWHRect(x * B, y * B, B, B), FilterMode.Nearest, MipmapMode.None, null);
      }
    });
  });
  return (
    <Canvas pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: w * B, height: h * B }}>
      <Picture picture={picture} />
      {children}
    </Canvas>
  );
}

/** The tiled scene beneath the native text. */
function recordScene(tiles: TileImages, tick: number, B: number): SkPicture {
  'worklet';
  const imageAt = (i: number) => {
    const t = tiles[i];
    return t.images.length > 1 ? t.images[tick] : t.images[0];
  };
  return createPicture(canvas => {
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      const img = imageAt(i);
      if (!img) continue;
      canvas.drawImageRectOptions(img, Skia.XYWHRect(0, 0, t.w, t.h), Skia.XYWHRect(t.tx * B, t.ty * B, t.w * B, t.h * B), FilterMode.Nearest, MipmapMode.None, null);
    }
  });
}

function MovingLayer({ layer: l, clock, B, r, reduced }: { layer: Layer; clock: SharedValue<number>; B: number; r: number; reduced: boolean }) {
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
      return [{ translateX: cx }, { translateY: bottom }, { scaleX: q.sx }, { scaleY: q.sy }, { translateX: -cx }, { translateY: -bottom }];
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
    <Group transform={transform} opacity={opacity}>
      <Image image={l.image} x={l.x * B} y={l.y * B} width={l.w * B} height={l.h * B} fit="fill" sampling={NEAREST} />
    </Group>
  );
}
