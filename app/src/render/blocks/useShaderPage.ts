import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { PixelRatio, Platform } from 'react-native';
import { skyClock } from '../../blocks/skyClock';
import { LOOP_MS, rates, schedule, type Piece, type Tick } from '../../blocks/playback';
import { makeShaderBuilder, skyAt, type ShaderTile } from '../../blocks/shaderBuffers';
import type { ShaderPack, StylePack } from '../../blocks/types';
import { flatWindowSky } from '../../blocks/windowLightSky';
import { speed } from '../speed';
import { makePageTextures, makeWindowInputs, prepareLighting, type LightingFrame } from './shaderPicture';

function buildLoop<T extends { rebuilt: number }>(steps: Tick[], build: (t: Tick) => T) {
  const start = performance.now();
  let firstMs = 0;
  const data = steps.map((step, i) => {
    const scene = build(step);
    if (i === 0) firstMs = performance.now() - start;
    return scene;
  });
  return { data, firstMs, loopMs: performance.now() - start, tiles: data[0]?.rebuilt ?? 0 };
}

const noSkySubscription = () => () => {};
export const rest: Tick = { at: 0, phase: 0, ripple: 0, frames: {} };
export function useShaderPage(
  enabled: boolean,
  pieces: readonly Piece[],
  w: number,
  h: number,
  style: StylePack,
  pack: ShaderPack,
  B: number,
  still: boolean,
  hourOverride?: number,
  viewport?: { x: number; y: number; w: number; h: number },
) {
  // The fallback's flat sky follows the hour too, so the clock runs whenever no hour is forced.
  const local = useSyncExternalStore(hourOverride === undefined ? skyClock.subscribe : noSkySubscription,
    skyClock.read, skyClock.read);
  const hour = hourOverride ?? local;
  const builder = useMemo(() => makeShaderBuilder(style, true), [style]);
  const textures = useMemo(() => makePageTextures(), []);
  const steps = useMemo(() => {
    if (!enabled || still) return [rest];
    const r = rates(pieces, builder.clean);
    return schedule({ ...r, ripple: 0 });
  }, [enabled, still, pieces, builder]);
  const built = useMemo(
    () => speed.time('tiles', () => buildLoop(enabled ? steps : [], (step) => {
      const scene = builder.build(pieces, w, h, step, viewport);
      speed.count('checked', scene.tiles.length);
      speed.count('rebuilt', scene.rebuilt);
      return scene;
    })),
    [enabled, builder, pieces, w, h, steps, viewport],
  );
  const data = built.data;
  // A new drawing window can select a different set of four lamps. When the
  // selected lights and scene inputs agree, sampled text is still valid.
  const selectedLights = useMemo(() => JSON.stringify(data.map(scene => scene.lights)), [data]);
  const contrastKey = useMemo(() => ({ pieces, style, pack, hour, B, w, h, steps, selectedLights }),
    [pieces, style, pack, hour, B, w, h, steps, selectedLights]);
  const pages = useMemo(() => data.map((s) => textures.page(s)), [data, textures]);
  useEffect(() => {
    textures.keep(new Set(data.flatMap((s) => s.tiles)));
  }, [textures, data]);
  useEffect(() => () => textures.keep(new Set<ShaderTile>()), [textures]);
  useWebResources(pages, disposePages);
  // Android SwiftShader can fault on switching from a cached full-page picture shader
  // to the cell-resolution shader. Both modes use direct draws on Android.
  const frames = useMemo(() => speed.time('light', () => {
    const prepared: LightingFrame[] = [];
    if (!data.length) return prepared;
    speed.count('lights', data.length);
    const windowInputs = makeWindowInputs(pack, hour);
    const physicalBlock = Math.round(B * PixelRatio.get());
    for (const [i, scene] of data.entries()) {
      const base = prepared[0]?.base;
      prepared.push(
        prepareLighting(
          scene,
          pages[i],
          pack,
          hour,
          B,
          physicalBlock,
          base ? { scene: prepared[0].sampleScene, shader: base } : undefined,
          Platform.OS !== 'android',
          windowInputs(scene),
        ),
      );
    }
    return prepared;
  }), [data, pages, pack, hour, B]);
  useWebResources(frames, disposeFrames);
  const sky = useMemo(() => skyAt(pack, hour), [pack, hour]);
  const flatSky = useMemo(() => enabled ? undefined : flatWindowSky(pack, hour), [enabled, pack, hour]);
  const scenes = useMemo(() => frames.map(frame => frame.sampleScene), [frames]);
  return {
    flatSky,
    contrastKey,
    measurement: built,
    builder,
    steps,
    ticks: useMemo(() => steps.map((t) => t.at), [steps]),
    loop: LOOP_MS,
    frames,
    sky,
    scene: scenes[0],
    scenes,
  };
}

function disposePages(pages: ReturnType<ReturnType<typeof makePageTextures>['page']>[]) {
  for (const children of pages) for (const shader of children) shader.dispose();
}

function disposeFrames(frames: LightingFrame[]) {
  const masks = new Set(frames.flatMap(frame => [frame.windowMask, frame.pageDaylight?.shader]));
  for (const shader of masks) shader?.dispose();
  const bases = new Set(frames.map((frame) => frame.base));
  for (const shader of bases) shader?.dispose();
  for (const frame of frames) frame.resting?.dispose();
}

function useWebResources<T extends object>(value: T, dispose: (value: T) => void) {
  const active = useRef<T | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    active.current = value;
    return () => {
      active.current = null;
      // Web Reanimated stops the old mapper and installs its replacement on
      // the next animation frame. Let that frame and its draws complete first.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (active.current !== value) dispose(value);
        }),
      );
    };
  }, [value, dispose]);
}




