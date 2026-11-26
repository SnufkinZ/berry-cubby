import { AlphaType, Canvas, ColorType, FilterMode, MipmapMode, processUniforms, TileMode, Skia, type SkPicture, type SkSurface, type ISkiaViewApi, type CanvasRef } from '@shopify/react-native-skia';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PixelRatio, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import { blockPt } from '../../blocks/grid';
import { WARM_CABIN } from '../../blocks/packs/warmCabin';
import { BlockCanvas } from '../../render/blocks/BlockCanvas';
import { buildBuffers } from './buffers';
import { LevelsSlider } from './levelsSlider';
import { drawBlockPass } from './blockPass';
import { makeBlockTarget } from './blockTarget';
import { blockDisplay, effects, lighting, lightModes, skyAt, type LightMode, type Effect } from './lighting';
import { H, placedRoom, START, TEXTS, W } from './room';

const viewApi = (globalThis as typeof globalThis & { SkiaViewApi: ISkiaViewApi }).SkiaViewApi;
const compiled = __DEV__ ? Skia.RuntimeEffect.Make(lighting) : null;
const display = __DEV__ ? Skia.RuntimeEffect.Make(blockDisplay) : null;
const B = blockPt(PixelRatio.get());
const width = W * B, height = H * B;
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

function Button({ label, onPress, active }: { label: string; onPress: () => void; active?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}
    style={[styles.button, active && styles.selected]}><Text style={{ color: active ? '#fff' : '#432f32' }}>{label}</Text></Pressable>;
}

function upload(pieces: ReturnType<typeof placedRoom>, paintedMarks: boolean) {
  const start = performance.now();
  const { bytes, lights, colours } = buildBuffers(pieces, paintedMarks);
  const packed = performance.now();
  const children = bytes.map((data, index) => {
    const blob = Skia.Data.fromBytes(data);
    try {
      const image = Skia.Image.MakeImage({ width: W, height: H, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Opaque }, blob, W * 4);
      if (!image) throw new Error('Could not create shader input image');
      try {
        return image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, index === 1 ? FilterMode.Linear : FilterMode.Nearest, MipmapMode.None);
      } finally { image.dispose(); }
    } finally { blob.dispose(); }
  });
  const [albedo, geometry, optics, backing] = children;
  return { children: [albedo, geometry, backing, optics], optics, lights, colours, packMs: packed - start, uploadMs: performance.now() - packed };
}

export default function ShaderSpike({ stillWater = false }: { stillWater?: boolean } = {}) {
  const fixedScene = useWindowDimensions().height >= height + 280;
  const [on, setOn] = useState(true);
  const [mode, setMode] = useState<LightMode>('Continuous');
  const [levels, setLevels] = useState(4);
  const [softGlow, setSoftGlow] = useState(false);
  const [paintedMarks, setPaintedMarks] = useState(true);
  const block = mode !== 'Continuous';
  const [smooth, setSmooth] = useState(true);
  const [half, setHalf] = useState(false);
  const [time, setTime] = useState(0.67);
  const [disabled, setDisabled] = useState<ReadonlySet<Effect>>(new Set());
  const [lamp, setLamp] = useState(START);

  const [fps, setFps] = useState(0);
  const [touching, setTouching] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const canvas = useRef<CanvasRef>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [armed, setArmed] = useState(false);
  const drag = useRef<{ x: number; y: number; at: number } | null>(null);
  const reference = useRef<{ pixels: Uint8Array | Float32Array; width: number; height: number } | null>(null);
  async function arm() {
    const image = await canvas.current?.makeImageSnapshotAsync();
    if (!image) return;
    try {
      const pixels = image.readPixels(0, 0, { width: image.width(), height: image.height(), colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
      if (!pixels) { setStatus('No reference pixels'); return; }
      reference.current = { pixels, width: image.width(), height: image.height() };
      setArmed(true);
      setStatus('Drag the lamp across an unlit surface.');
    } finally { image.dispose(); }
  }
  const contact = useRef({ px: 0, py: 0, x: 0, y: 0 });
  const pieces = useMemo(() => placedRoom(lamp.x, lamp.y), [lamp.x, lamp.y]);
  const inputs = useMemo(() => on && compiled ? upload(pieces, paintedMarks) : null, [on, pieces, paintedMarks]);
  useEffect(() => () => inputs?.children.forEach(child => child.dispose()), [inputs]);


  const flags = effects.map(effect => disabled.has(effect) ? 0 : 1);
  const scale = !block && half ? 2 : 1;
  const uniforms = {
    ...skyAt(flags[11] ? time : 0.5), lights: inputs?.lights ?? [], colours: inputs?.colours ?? [],
    cellSize: B / scale, clock: 0, smoothNormals: Number(!block && smooth),
    blockMode: Number(block), levels: mode === 'Per block, stepped' ? levels : 0, softGlow: Number(softGlow && (flags[8] || flags[9])), flagsA: flags.slice(0, 4),
    flagsB: flags.slice(4, 8), flagsC: flags.slice(8, 12)
  };
  // Force a pixel read only in this diagnostic. A changed, bright emitter pixel
  // proves the changed picture rendered; this timer includes observation overhead.
  async function sample(x: number, y: number) {
    const image = await canvas.current?.makeImageSnapshotAsync();
    if (!image) throw new Error('No snapshot');
    try {
      const rgb = image.readPixels(Math.floor((x + 0.5) * image.width() / W), Math.floor((y + 0.5) * image.height() / H),
        { width: 1, height: 1, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
      if (!rgb) throw new Error('No readback');
      return rgb[0] + rgb[1];
    } finally { image.dispose(); }
  }
  const drawing = useRef({ inputs, uniforms, scale, lamp });
  useLayoutEffect(() => { drawing.current = { inputs, uniforms, scale, lamp }; });
  useEffect(() => {
    let id = 0, start = performance.now(), frames = 0;
    let previous: SkPicture | undefined;
    let target: SkSurface | undefined;
    function tick() {
      const now = performance.now();
      const state = drawing.current;
      if (on && compiled && canvas.current && state.inputs) {
        const recorder = Skia.PictureRecorder();
        const surface = recorder.beginRecording(Skia.XYWHRect(0, 0, width / state.scale, height / state.scale));
        const blockPass = state.uniforms.blockMode === 1;
        const values = processUniforms(compiled, { ...state.uniforms,
          cellSize: blockPass ? 1 : state.uniforms.cellSize, clock: stillWater ? 0 : now / 1000 % 4096 });
        const shader = compiled.makeShaderWithChildren(values, state.inputs.children);
        const paint = Skia.Paint();
        paint.setShader(shader);
        if (blockPass) {
          try {
            if (!display) throw new Error('Block display shader did not compile');
            target ??= makeBlockTarget(W, H);
            drawBlockPass(target, surface, paint, display, state.inputs.optics, state.uniforms);
          } catch (error) {
            paint.dispose();
            shader.dispose();
            recorder.dispose();
            target?.dispose();
            target = undefined;
            setStatus('Block lighting unavailable: ' + String(error));
            setMode('Continuous');
            id = requestAnimationFrame(tick);
            return;
          }
        } else {
          surface.drawPaint(paint);
        }
        const picture = recorder.finishRecordingAsPicture();
        paint.dispose(); shader.dispose(); recorder.dispose();
        // The picture owns its shader graph. Replace it before releasing the old handle.
        viewApi.setJsiProperty(canvas.current.getNativeId(), 'picture', picture);
        previous?.dispose();
        previous = picture;
        const event = drag.current, ref = reference.current;
        if (event && ref && event.x === state.lamp.x && event.y === state.lamp.y) {
          drag.current = null;
          reference.current = null;
          const i = 4 * (Math.floor((event.y + 0.5) * ref.height / H) * ref.width + Math.floor((event.x + 0.5) * ref.width / W));
          const baseline = ref.pixels[i] + ref.pixels[i + 1];
          void sample(event.x, event.y).then(value => {
            const ms = performance.now() - event.at;
            const verified = value > baseline + 20;
            if (alive.current) {
              setArmed(false);
              setStatus(verified ? 'Drag to verified pixel: ' + ms.toFixed(1) + ' ms' : 'Drag sample inconclusive');
              console.info('SPIKE_DRAG ' + JSON.stringify({ ms, verified, baseline, value }));
            }
          }).catch(e => { if (alive.current) { setArmed(false); setStatus(String(e)); } });
        }
      }
      frames++;
      if (now - start >= 1000) {
        setFps(Math.round(frames * 1000 / (now - start))); frames = 0; start = now;
      }
      id = requestAnimationFrame(tick);
    }
    id = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(id); previous?.dispose(); target?.dispose(); };
  }, [on, stillWater]);
  function updateLamp(e: GestureResponderEvent, begin: boolean) {
    const at = performance.now();
    const t = e.nativeEvent;
    if (begin) {
      setTouching(true);
      const x = t.locationX / B, y = t.locationY / B;
      const grab = Math.abs(x - lamp.x) < 5 && Math.abs(y - lamp.y) < 5;
      contact.current = { px: t.pageX, py: t.pageY, x: grab ? lamp.x : x, y: grab ? lamp.y : y };
    }
    const c = contact.current;
    const x = clamp(Math.round(c.x + (t.pageX - c.px) / B), 3, W - 4);
    const y = clamp(Math.round(c.y + (t.pageY - c.py) / B), 2, H - 3);
    if (reference.current && !begin && Math.hypot(t.pageX - contact.current.px, t.pageY - contact.current.py) > 8 * B) drag.current = { x, y, at };
    setLamp(prev => prev.x === x && prev.y === y ? prev : { x, y });
  }
  function flip(effect: Effect) {
    const next = new Set(disabled);
    if (next.has(effect)) next.delete(effect); else next.add(effect);
    setDisabled(next);
  }

  async function probe() {
    setBusy(true);
    const rows = [];
    try {
      for (let i = 0; i < 10 && alive.current; i++) {
        const x = i % 2 ? 70 : 30, y = 56;
        const before = await sample(x, y);
        const started = performance.now();
        setLamp({ x, y });
        let observed = false;
        do {
          await frame();
          if (!alive.current) return;
          if (await sample(x, y) > before + 20) { observed = true; break; }
        } while (performance.now() - started < 1500);
        const measured = drawing.current.inputs;
        if (!measured) return;
        rows.push({ latency: observed ? performance.now() - started : null, pack: measured.packMs, image: measured.uploadMs });
      }
      console.info('SPIKE_PROBE ' + JSON.stringify(rows));
      const ok = rows.flatMap(row => row.latency === null ? [] : [row.latency]).sort((a, b) => a - b);
      setStatus('Move to verified pixel: ' + (ok.length ? ok[Math.floor(ok.length / 2)].toFixed(1) + ' ms' : 'unverified') + ' (' + ok.length + '/10)');
    } catch (e) { console.info('SPIKE_PROBE_ERROR ' + String(e)); setStatus(String(e)); }
    finally { if (alive.current) { setBusy(false); setLamp(lamp); } }
  }
  const slideStart = useRef({ px: 0, value: 0 });
  const sliderWidth = width - 24;
  function slide(e: GestureResponderEvent, begin: boolean) {
    const t = e.nativeEvent;
    if (begin) { slideStart.current = { px: t.pageX, value: t.locationX / sliderWidth }; setTouching(true); }
    setTime(clamp(slideStart.current.value + (t.pageX - slideStart.current.px) / sliderWidth, 0, 1));
  }
  const scene = (
    <View testID="spike-scene" style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
      {on && compiled ? <>
        <View pointerEvents="none" style={{ width: width / scale, height: height / scale, transform: [{ scale }] }}>
          <Canvas ref={canvas} colorSpace="srgb" opaque android={{ surfaceType: 'SurfaceView' }} style={{ flex: 1 }} />
        </View>
        {TEXTS.map(t => <View key={t.node} pointerEvents="none" style={{ position: 'absolute', left: t.x * B, top: t.y * B, width: t.w * B, height: t.h * B, justifyContent: 'center' }}>
          <Text style={{ fontSize: t.size, color: t.colour === 'ink' && time > 0.78 ? '#ffe9ca' : WARM_CABIN.text[t.colour], textAlign: 'center' }}>{t.text}</Text>
        </View>)}
      </> : <BlockCanvas pack={WARM_CABIN} w={W} h={H} pieces={pieces} texts={TEXTS} />}
      <View testID="lamp-drag" style={StyleSheet.absoluteFill} onStartShouldSetResponder={() => !busy}
        onResponderGrant={e => updateLamp(e, true)} onResponderMove={e => updateLamp(e, false)}
        onResponderRelease={() => setTouching(false)} onResponderTerminate={() => setTouching(false)}
        onResponderTerminationRequest={() => false} />
    </View>
  );
  const controls = <>
    <Text testID="spike-fps">{fps} fps (JS frames) · {on ? block ? '106 × 96 light cells' : half ? '½ resolution' : 'Full resolution' : 'Stage B'}</Text>
    {!compiled && <Text>SkSL compilation failed. Showing Stage B.</Text>}
    <Text>Drag the lamp or touch a cell to place it there.</Text>
    {on && <>
      <View style={styles.row}>{lightModes.map(choice =>
        <Button key={choice} label={choice} active={mode === choice} onPress={() => setMode(choice)} />)}</View>
      <View style={styles.row}>
        <Button label="Painted light marks" active={paintedMarks} onPress={() => setPaintedMarks(!paintedMarks)} />
        {block && <Button label="Soft glow over blocks" active={softGlow} onPress={() => setSoftGlow(!softGlow)} />}
      </View>
      {mode === 'Per block, stepped' && <LevelsSlider value={levels} onChange={setLevels} width={sliderWidth} onTouch={setTouching} />}
    </>}
    <View style={styles.row}>
      <Button label="Shader" active={on} onPress={() => setOn(!on)} />
      {on && !block && <Button label="Smooth normals" active={smooth} onPress={() => setSmooth(!smooth)} />}
      {on && !block && <Button label="Half resolution" active={half} onPress={() => setHalf(!half)} />}
    </View>
    <Text>Time of day · {time < 0.33 ? 'Afternoon' : time < 0.8 ? 'Evening' : 'Night'}</Text>
    <View testID="sky-slider" accessible accessibilityRole="adjustable" accessibilityLabel="Time of day"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(time * 100) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={e => setTime(clamp(time + (e.nativeEvent.actionName === 'increment' ? 0.1 : -0.1), 0, 1))}
      style={{ width: sliderWidth, height: 40, justifyContent: 'center' }} onStartShouldSetResponder={() => true}
      onResponderGrant={e => slide(e, true)} onResponderMove={e => slide(e, false)} onResponderTerminationRequest={() => false}
      onResponderRelease={() => setTouching(false)} onResponderTerminate={() => setTouching(false)}>
      <View pointerEvents="none" style={{ height: 5, backgroundColor: '#87788c', borderRadius: 3 }} />
      <View pointerEvents="none" style={{ position: 'absolute', left: time * (sliderWidth - 14), width: 14, height: 20, borderRadius: 7, backgroundColor: '#613d56' }} />
    </View>
    <View style={styles.row}>{effects.map(e => <Button key={e} label={e} active={!disabled.has(e)} onPress={() => flip(e)} />)}</View>
    {on && compiled && <Button label={busy ? 'Measuring…' : 'Measure lamp move'} onPress={() => { if (!busy) void probe(); }} />}
    {on && compiled && <Button label={armed ? 'Drag armed' : 'Time next drag'} active={armed} onPress={() => { if (!busy) void arm(); }} />}
    {!!status && <Text>{status}</Text>}
  </>;
  if (!fixedScene) {
    return <ScrollView scrollEnabled={!touching} contentContainerStyle={styles.content}>{scene}{controls}</ScrollView>;
  }
  return <View style={{ flex: 1, alignItems: 'center', paddingTop: 8 }}>
    {scene}
    <ScrollView style={{ alignSelf: 'stretch' }} scrollEnabled={!touching} contentContainerStyle={styles.content}>
      {controls}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  content: { alignItems: 'center', padding: 8, paddingBottom: 100, gap: 7 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, justifyContent: 'center', maxWidth: 420 },
  button: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 7, backgroundColor: '#e9dfd2' },
  selected: { backgroundColor: '#5a4250' },
});
