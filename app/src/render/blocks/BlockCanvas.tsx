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
import { Canvas, Group, Picture, type CanvasRef, useClock } from '@shopify/react-native-skia';
import { forwardRef, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PixelRatio, View, type TextStyle } from 'react-native';
import { useDerivedValue, useReducedMotion, useSharedValue } from 'react-native-reanimated';

import { spawn, type Play } from '../../blocks/effects';
import { blockPx } from '../../blocks/grid';
import type { HitPiece, PieceKind } from '../../blocks/hit';
import { WARM_CABIN_SHADER } from '../../blocks/packs/warmCabinShader';
import {
  TILE,
  makeSceneBuilder,
  playback,
  tickAt,
  type Piece,
  type Playback,
  type Tick,
} from '../../blocks/playback';
import type { ShaderPack, StylePack } from '../../blocks/types';
import { LayLayer, MovingLayer, Particles, useCanvasEffects, type CanvasBuild } from './CanvasEffects';
import { CanvasProbeContext } from './canvasProbe';
import { recordScene, tileImage } from './CanvasTiles';
import type { DraggedPiece } from '../../blocks/shaderBuffers';
import { canLight } from './shaderPicture';
import { useLightingPicture } from './useLightingPicture';
import { TextOverlay, useTextBoxes } from './TextOverlay';
import type { ArrangeGesture } from './useArrange';
import { useBlockPress } from './useBlockPress';
import { useDevicePower } from './useDevicePower';
import { LampGestureSurface, useLampGesture } from './useLampGesture';
import { useShaderPage } from './useShaderPage';
import { useRoomSurface, type Surface } from './surface';
import { PageDaylight } from './PageDaylight';
import { ViewerHalo } from './ViewerHalo';
import { flatLightness, shaderLightness, type ReadLightness } from './statusBand';

import type { SceneMotion } from './motion';

export interface CanvasPiece extends Piece {
  layoutX?: number;
  skinnedFrame?: boolean;
  kind?: PieceKind;
  /** Extra paint layers share their node's text and hit target. */
  node?: string;
  /** Position before scroll projection, for tree-change animations. */
  layoutY?: number;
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
  lit?: number;
  size?: number;
  font?: 'short' | 'long';
  weight?: TextStyle['fontWeight'];
  family?: string;
  photo?: { uri: string; label: string };
  align?: TextStyle['textAlign'];
  maxLines?: number;
  outline?: string;
  glow?: string;
  clip?: { x: number; y: number; w: number; h: number };
}

export interface BlockCanvasHandle {
  /** Plays an official effect at a page cell (the `effect` node, §5.10). */
  play(type: string, at: { x: number; y: number }, opts?: Pick<Play, 'blocks' | 'count' | 'direction' | 'anchor'>): void;
}

export interface ScrollRegionGesture {
  initial: number;
  max: number;
  move(offset: number): void;
}

export interface BlockCanvasProps {
  pack: StylePack;
  /** The page size in blocks. */
  w: number;
  h: number;
  pieces: readonly CanvasPiece[];
  motion?: SceneMotion;
  texts?: readonly TextFrame[];
  arrange?: ArrangeGesture;
  lifting?: boolean;
  embedded?: boolean;
  /** A fixed Android view, whatever the rooms use (the canvas comparison). */
  surface?: Surface;
  shader?: boolean;
  shaderPack?: ShaderPack;
  hour?: number;
  lowPower?: boolean;
  onStatusSurface?: (read?: ReadLightness) => void;
  onBufferBuild?: (m: { firstMs: number; loopMs: number; tiles: number }) => void;
  viewport?: { x: number; y: number; w: number; h: number };
  /** Direct manipulation overrides automatic hop animations for these pieces. */
  drag?: {
    id: string;
    companions?: readonly string[];
    bounds?: { minX: number; maxX: number; minY: number; maxY: number };
    move: (x: number, y: number) => void;
  };
  onPressState?: (id?: string) => void;
  scrollGesture?: (x: number, y: number) => ScrollRegionGesture | undefined;
  onTap?: (id: string, at: { x: number; y: number; sheet?: number; block?: string }) => void;
  /** Her builds for this page (design_block_world §5.10.1). */
  build?: CanvasBuild;
  /** Told while her build plays, so the page can hold the one tap that ends it. */
  onBuilding?: (finish: (() => void) | undefined) => void;
}

const NO_TEXT: readonly TextFrame[] = [];

export const BlockCanvas = forwardRef<BlockCanvasHandle, BlockCanvasProps>(function BlockCanvas(
  {
    pack,
    w,
    h,
    pieces,
    texts = NO_TEXT,
    motion,
    onTap,
    onPressState,
    scrollGesture,
    arrange,
    lifting = false,
    embedded = false,
    surface,
    shader = true,
    shaderPack = WARM_CABIN_SHADER,
    hour,
    lowPower,
    onStatusSurface,
    viewport,
    drag,
    onBufferBuild,
    build,
    onBuilding,
  },
  ref,
) {
  const r = PixelRatio.get();
  const B = blockPx(r) / r; // points per block, a whole number of physical pixels
  const reduced = useReducedMotion();
  const localCanvas = useRef<CanvasRef>(null);
  const roomSurface = useRoomSurface();
  const surfaceType = surface ?? (embedded ? 'TextureView' : roomSurface);
  const previewCanvas = useContext(CanvasProbeContext);
  const canvasRef = (__DEV__ && previewCanvas?.canvas) || localCanvas;
  const deviceSaving = useDevicePower();
  const lighting = shader && canLight && !deviceSaving && !lowPower;
  const clock = useClock();
  const builder = useMemo(() => makeSceneBuilder(pack, false, true), [pack]);
  const { layers, textMotions, moving, resting, emit, seed, particles, effectActive, building, finish } = useCanvasEffects(
    pieces,
    pack,
    builder,
    clock,
    reduced,
    lighting,
    drag,
    lifting,
    motion,
    build,
    texts,
  );
  useEffect(() => {
    onBuilding?.(building ? finish : undefined);
  }, [building, finish, onBuilding]);
  const still = reduced;
  // The first frame at once; the full loop right after, so a page shows before it animates.
  const light = useShaderPage(lighting, resting, w, h, pack, shaderPack, B, still, hour, viewport);
  const measurement = light.measurement;
  useEffect(() => {
    if (lighting)
      onBufferBuild?.({
        firstMs: measurement.firstMs,
        loopMs: measurement.loopMs,
        tiles: measurement.tiles,
      });
  }, [lighting, measurement, onBufferBuild]);
  const first = useMemo(
    () =>
      lighting
        ? {
            w,
            h,
            tiles: [],
            data: new Map(),
            steps: light.steps,
            ticks: light.ticks,
            loop: light.loop,
          }
        : playback(resting, pack, w, h, true, builder, light.flatSky),
    [resting, pack, w, h, builder, lighting, light.steps, light.ticks, light.loop, light.flatSky],
  );
  const readLightness = useMemo(() => {
    if (!onStatusSurface) return;
    if (!lighting) return flatLightness(first);
    if (light.scene) return shaderLightness(light.scene, light.sky, shaderPack);
  }, [onStatusSurface, lighting, first, light.scene, light.sky, shaderPack]);
  useLayoutEffect(() => {
    onStatusSurface?.(readLightness);
    return () => onStatusSurface?.();
  }, [onStatusSurface, readLightness]);
  // Keep the drawing surface near the viewport. Scene and hit coordinates stay in page blocks.
  const start = viewport ? Math.max(0, Math.min(h - 1, (Math.floor(viewport.y / TILE) - 1) * TILE)) : 0;
  const end = viewport ? Math.min(h, (Math.ceil((viewport.y + viewport.h) / TILE) + 1) * TILE) : h;
  const surfaceH = Math.max(1, end - start);
  const [full, setFull] = useState<{ of: Playback; pb: Playback } | null>(null);
  useEffect(() => {
    if (still || lighting) return;
    const id = setTimeout(
      () =>
        setFull({
          of: first,
          pb: playback(resting, pack, w, h, false, builder, light.flatSky),
        }),
      0,
    );
    return () => clearTimeout(id);
  }, [first, resting, pack, w, h, still, builder, lighting, light.flatSky]);
  const pb = !still && full?.of === first ? full.pb : first;

  const tiles = useMemo(
    () =>
      pb.tiles.map((t) => ({
        ...t,
        images: t.keys.map((k) => tileImage(k, pb.data.get(k)!)),
      })),
    [pb],
  );

  const sky = light.sky;
  const ticks = pb.ticks;
  const loop = pb.loop;
  const stepClock = ticks.length > 1 ? clock : undefined;
  const tick = useDerivedValue(() => (stepClock ? tickAt(ticks, loop, stepClock.value) : 0));

  useImperativeHandle(
    ref,
    () => ({
      play(type, at, opts) {
        emit(
          spawn(pack, {
            type,
            at,
            now: clock.value,
            seed: seed.current++,
            ...opts,
          }),
        );
      },
    }),
    [emit, pack, clock, seed],
  );

  // A gesture samples the UI clock once. Transition input always uses the new tree.
  const hitsAt = (step: Tick) =>
    pieces.map(
      (p): HitPiece => ({
        id: p.node ?? p.id,
        paintOnly: p.node !== undefined,
        frameGrip: p.skinnedFrame ? p.size : undefined,
        kind: p.kind ?? 'art',
        x: p.x,
        y: p.y,
        raster: builder.raster(p, step),
        clip: p.clip,
      }),
    );
  const currentHits = () => hitsAt(pb.steps[tickAt(pb.ticks, pb.loop, clock.get())]);
  const boxes = useTextBoxes(pieces, texts, pack);
  const scenes = light.scenes;
  const pointerLight = useSharedValue<DraggedPiece | null>(null);
  const visibleTiles = useMemo(() => viewport ? tiles.filter(t => t.ty < end && t.ty + t.h > start) : tiles, [tiles, viewport, start, end]);
  const fallbackPicture = useDerivedValue(() => recordScene(visibleTiles, lighting ? 0 : tick.value, B));
  const livePicture = useLightingPicture(light.frames, tick, clock, pointerLight, reduced, fallbackPicture);
  const { revealed, sampled, responder } = useBlockPress(
    B,
    r,
    w,
    h,
    boxes,
    pack,
    canvasRef,
    lighting,
    reduced,
    currentHits,
    onTap,
    drag?.id,
    onPressState,
    scrollGesture,
    start,
    surfaceH,
    arrange,
  );
  const [lampHeld, setLampHeld] = useState(false);
  const gesture = useLampGesture(
    drag,
    pieces,
    builder,
    pb.steps,
    tick,
    pointerLight,
    B,
    setLampHeld,
    __DEV__ ? previewCanvas?.onCell : undefined,
  );

  const daylight = lighting && shaderPack.pageWindow.enabled ? (
    <PageDaylight clock={clock} tick={tick} frames={light.frames} reduced={reduced} />
  ) : null;
  const halo = lighting && shaderPack.viewerHalo.strength > 0 ? (
    <ViewerHalo frames={light.frames} B={B} tick={tick} pointer={pointerLight} />
  ) : null;
  const effects =
    layers.length || effectActive ? (
      <>
        {layers.map((layer) => layer.lay ? (
          <LayLayer
            key={layer.id + '|lay|' + layer.start}
            layer={layer}
            clock={clock}
            B={B}
            r={r}
            scenes={lighting ? scenes : undefined}
            tick={tick}
            sky={sky}
            shaderPack={shaderPack}
          />
        ) : layer.image && (
          <MovingLayer
            key={layer.id + '|' + layer.start}
            layer={layer as typeof layer & { image: NonNullable<typeof layer.image> }}
            clock={clock}
            B={B}
            r={r}
            reduced={reduced}
            scenes={lighting ? scenes : undefined}
            tick={tick}
            sky={sky}
            shaderPack={shaderPack}
          />
        ))}
        {effectActive && (
          <Particles
            particles={particles}
            origins={motion?.effectOrigins}
            motions={Object.fromEntries(textMotions)}
            clock={clock}
            tick={tick}
            B={B}
            r={r}
            scenes={lighting ? scenes : undefined}
            sky={sky}
            shaderPack={shaderPack}
          />
        )}
      </>
    ) : null;
  return (
    <LampGestureSurface gesture={gesture} enabled={!!drag} width={w * B} height={h * B}>
      <View style={{ width: w * B, height: h * B }} {...responder}>
        <Canvas
          key={surfaceType}
          ref={canvasRef}
          colorSpace={lighting ? 'srgb' : undefined}
          android={{ surfaceType }}
          style={viewport ? { position: 'absolute', left: 0, top: start * B, width: w * B, height: surfaceH * B } : { width: w * B, height: h * B }}
          pointerEvents="none"
        >
          <Group transform={viewport ? [{ translateY: -start * B }] : undefined}>
            <Picture picture={livePicture} />
            {lighting && effects}
            {daylight}
            {halo}
          </Group>
        </Canvas>
        <TextOverlay
          texts={texts}
          motion={textMotions}
          clock={clock}
          reduced={reduced}
          pieces={pieces}
          pack={pack}
          boxes={boxes}
          builder={builder}
          moving={moving}
          pb={pb}
          tiles={tiles}
          tick={tick}
          w={w}
          h={h}
          B={B}
          scenes={scenes}
          sky={sky}
          shaderPack={shaderPack}
          lighting={lighting}
          revealed={revealed}
          sampled={sampled}
          lightingFrames={light.frames}
          lightingKey={light.contrastKey}
          changingLight={lifting || (!!drag && lampHeld) || !!layers.length || effectActive}
          window={viewport ? { start, end } : undefined}
        >
          {!lighting && effects}
        </TextOverlay>
      </View>
    </LampGestureSurface>
  );
});
