import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bubble, Me } from '../../design/components';
import { Composer } from '../../shell/her';
import { openQuickJs, type Update } from './quickjs';
import { bitmap, Board, canvasWidth, cellPx, type Bitmap, type Renderer } from './renderers';
import { applyPatch, cases, cyclePatch, patchRect, sheets, sprites, tiles, type Case } from './workload';

export type Run = { test: Case; renderer: Renderer; seconds: number; token: string };

function createScene(test: Case, renderer: Renderer) {
  const background = sheets(test).map(piece => bitmap(renderer, piece));
  const rect = patchRect(test);
  const patchTiles = test.id === 'S4' || test.size ? tiles(rect) : [];
  const objects = test.id === 'S3'
    ? Array.from({ length: 30 }, (_, index) => sprites(index).map(piece => bitmap(renderer, piece)))
    : [];
  return { background, rect, patchTiles, objects };
}

function Overlay({ position, dialog, toggle, onDrag }: {
  position: Animated.ValueXY; dialog: boolean; toggle: () => void; onDrag: (active: boolean) => void;
}) {
  const [appearance] = useState(() => new Animated.Value(0));
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gesture) => Math.hypot(gesture.dx, gesture.dy) > 6,
    onPanResponderGrant: () => { position.stopAnimation(); onDrag(true); },
    onPanResponderMove: (_, gesture) => position.setValue({ x: gesture.moveX - 46, y: gesture.moveY - 70 }),
    onPanResponderRelease: () => onDrag(false),
    onPanResponderTerminate: () => onDrag(false),
  }), [position, onDrag]);

  useEffect(() => {
    const animation = Animated.timing(appearance, { toValue: +dialog, duration: 210, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [appearance, dialog]);

  return <>
    <Animated.View {...pan.panHandlers} style={[styles.figure, { transform: position.getTranslateTransform() }]}>
      <Pressable accessibilityLabel="Toggle companion dialog" onPress={toggle}><Me size="l" /></Pressable>
    </Animated.View>
    <Animated.View pointerEvents={dialog ? 'box-none' : 'none'} style={[styles.overlay, { opacity: appearance }]}>
      <Pressable style={styles.scrim} accessibilityLabel="Close dialog" onPress={toggle} />
      <Animated.View style={[styles.dialog, { transform: [{ translateY: appearance.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }] }]}>
        <Bubble><Text style={styles.message}>What should we build here?</Text></Bubble>
        <Composer onSend={toggle} />
      </Animated.View>
    </Animated.View>
  </>;
}

export function BlockCanvasSpike({ run, home }: { run?: Run; home: (test: Case, renderer: Renderer) => void }) {
  const safe = useSafeAreaInsets();
  const [renderer, setRenderer] = useState<Renderer>('skia');
  if (!run) return <ScrollView contentContainerStyle={[styles.menu, { paddingTop: safe.top + 16 }]}>
    <Text style={styles.title}>Block canvas benchmark</Text>
    <Pressable onPress={() => setRenderer(renderer === 'skia' ? 'native' : 'skia')}><Text style={styles.button}>Renderer · {renderer}</Text></Pressable>
    {cases.map(test => <Pressable key={test.id} onPress={() => home(test, renderer)}><Text style={styles.button}>{test.id}</Text></Pressable>)}
  </ScrollView>;
  return <Experiment key={run.token} run={run} topInset={safe.top} />;
}

function Experiment({ run, topInset }: { run: Run; topInset: number }) {
  const { test, renderer, seconds, token } = run;
  const [scene] = useState(() => createScene(test, renderer));
  const [dynamic, setDynamic] = useState<Bitmap[]>(() => scene.objects.map(frames => frames[0]));
  const pieces = useMemo(() => [...scene.background, ...dynamic], [dynamic, scene]);
  const [status, setStatus] = useState('Warming up');
  const [fps, setFps] = useState('—');
  const [dialog, setDialog] = useState(false);
  const [position] = useState(() => new Animated.ValueXY({ x: 24, y: 156 }));
  const [probe] = useState(() => new Animated.Value(0));
  const scroll = useRef<ScrollViewInstance>(null);
  const drag = useRef({ active: false, count: 0 });
  const [onDrag] = useState(() => (active: boolean) => {
    drag.current.active = active;
    if (active) drag.current.count++;
  });

  useEffect(() => {
    const pulse = Animated.loop(Animated.sequence([
      Animated.timing(probe, { toValue: 1, duration: 500, useNativeDriver: true, isInteraction: false }),
      Animated.timing(probe, { toValue: 0, duration: 500, useNativeDriver: true, isInteraction: false }),
    ]));
    pulse.start();
    return () => pulse.stop();
  }, [probe]);

  useEffect(() => {
    let cancelled = false;
    let frame = 0;
    let activeAnimation: Animated.CompositeAnimation | undefined;
    let engine: Awaited<ReturnType<typeof openQuickJs>> | undefined;
    const updates: Pick<Update, 'seq' | 'emitted'>[] = [];
    const raf: number[] = [];
    let failure: string | undefined;
    let failedTurns = 0;
    let sequence = 1;
    let inFlight = false;
    let realStart = 0;
    let lastHud = 0;
    let lastHudIndex = 0;
    let motionStep = -1;
    let dialogStep = -1;
    let colorStep = -1;
    let scrollStep = -1;
    let previousFrames: Bitmap[] = [];
    let nextDue = 0;
    let requested = 0;

    const apply = (update: Update) => {
      setDynamic(scene.patchTiles.map(tile => bitmap(renderer, applyPatch(tile, scene.rect, update.cells))));
    };

    const prepare = async () => {
      if (test.size) {
        engine = await openQuickJs(scene.rect);
        if (cancelled) { engine.close(); return; }
        apply(engine.first);
      }
      if (test.id === 'S4') setDynamic(scene.patchTiles.map(tile => bitmap(renderer, cyclePatch(tile, 0))));
      const start = performance.now() + 1800;
      const end = start + seconds * 1000;
      const tick = () => {
        if (cancelled) return;
        const now = performance.now();
        if (now < start) { frame = requestAnimationFrame(tick); return; }
        const elapsed = now - start;
        if (realStart === 0) {
          realStart = Date.now();
          lastHud = now;
          setStatus('Measuring');
          console.info(`BlockSpike ${JSON.stringify({ event: 'start', token, realStart })}`);
        }
        if (now >= end) {
          const realEnd = Date.now();
          setStatus(failure ? 'Failed' : 'Complete');
          for (let i = 0; i < updates.length; i += 25) {
            console.info(`BlockSpike ${JSON.stringify({ event: 'updates', token, updates: updates.slice(i, i + 25) })}`);
          }
          console.info(`BlockSpike ${JSON.stringify({ event: 'done', token, realStart, realEnd, raf, requested, drags: drag.current.count, failure, failedTurns })}`);
          engine?.close();
          return;
        }
        raf.push(Math.round(elapsed * 10) / 10);
        if (now - lastHud >= 750) {
          setFps(((raf.length - lastHudIndex) * 1000 / (now - lastHud)).toFixed(1));
          lastHud = now;
          lastHudIndex = raf.length;
        }
        if (test.scroll) {
          const step = Math.floor(elapsed / 420);
          if (step !== scrollStep) {
            scrollStep = step;
            scroll.current?.scrollTo({ y: step % 2 === 0 ? 142 : 0, animated: true });
          }
        }
        if (test.id === 'S6') {
          const movement = Math.floor((elapsed - 900) / 620);
          if (movement >= 0 && movement !== motionStep && !drag.current.active) {
            motionStep = movement;
            activeAnimation?.stop();
            activeAnimation = Animated.timing(position, {
              toValue: { x: movement % 2 ? 24 : 220, y: movement % 2 ? 156 : 298 }, duration: 600, useNativeDriver: true,
            });
            activeAnimation.start();
          }
          const open = Math.floor((elapsed + 480) / 920);
          if (open !== dialogStep) { dialogStep = open; setDialog(open % 2 === 1); }
        }
        if (scene.objects.length) {
          const next = scene.objects.map((frames, i) => frames[Math.floor((elapsed + (i % 6) * 125 / 6) / 125) % frames.length]);
          if (next.some((art, i) => art !== previousFrames[i])) { previousFrames = next; setDynamic(next); }
        }
        if (test.id === 'S4') {
          const step = Math.floor(elapsed / 100);
          if (step !== colorStep) {
            colorStep = step;
            setDynamic(scene.patchTiles.map(tile => bitmap(renderer, cyclePatch(tile, step))));
          }
        }
        if (engine && test.rate && elapsed >= nextDue) {
          const slot = Math.floor(elapsed * test.rate / 1000) + 1;
          nextDue = slot * 1000 / test.rate;
          requested = slot;
          const target = engine;
          if (!inFlight) {
            inFlight = true;
            target.execute(sequence++).then(update => {
              if (cancelled || performance.now() >= end) return;
              updates.push({ seq: update.seq, emitted: update.emitted });
              apply(update);
            }).catch(async error => {
              failure = String(error);
              failedTurns++;
              // A fault is sticky in the native room runtime. Resume with a fresh handle.
              target.close();
              engine = undefined;
              if (cancelled || performance.now() >= end) return;
              try {
                const replacement = await openQuickJs(scene.rect);
                if (cancelled || performance.now() >= end) replacement.close();
                else engine = replacement;
              } catch (recoveryError) {
                failure = String(recoveryError);
              }
            }).finally(() => { inFlight = false; });
          }
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    prepare().catch(error => {
      if (cancelled) return;
      setStatus(String(error));
      console.info(`BlockSpike ${JSON.stringify({ event: 'error', token, failure: String(error) })}`);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      activeAnimation?.stop();
      engine?.close();
    };
  }, [position, renderer, scene, seconds, test, token]);

  return <View style={[styles.root, { paddingTop: topInset }]}>
    <View style={styles.bar}>
      <Text style={styles.hud}>{test.id} · {renderer} · {__DEV__ ? 'Debug' : 'Release'} · {cellPx}px</Text>
      <Text style={styles.hud}>{fps} JS FPS · {status}</Text>
      <Animated.View style={[styles.probe, { transform: [{ translateX: probe.interpolate({ inputRange: [0, 1], outputRange: [0, 22] }) }] }]} />
    </View>
    <ScrollView ref={scroll} scrollEnabled={test.scroll === true} removeClippedSubviews={renderer === 'skia' ? false : undefined}
      showsVerticalScrollIndicator={false} contentContainerStyle={styles.boardWrap}>
      <View testID="spike-canvas" collapsable={false} style={{ width: canvasWidth }}><Board renderer={renderer} pieces={pieces} /></View>
      {test.scroll && <View style={styles.tail} />}
    </ScrollView>
    {test.id === 'S6' && <Overlay position={position} dialog={dialog} onDrag={onDrag} toggle={() => setDialog(value => !value)} />}
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f6f0dc' },
  menu: { backgroundColor: '#f6f0dc', padding: 20, gap: 8 },
  title: { fontSize: 23, fontWeight: '700', color: '#181818' },
  button: { backgroundColor: '#e2aa78', color: '#181818', padding: 12, borderRadius: 6, fontSize: 16 },
  bar: { height: 44, backgroundColor: '#251e22', justifyContent: 'center', paddingHorizontal: 12 },
  hud: { color: '#fff', fontSize: 12, fontVariant: ['tabular-nums'] },
  probe: { position: 'absolute', right: 30, top: 18, width: 4, height: 4, backgroundColor: '#f6f0dc' },
  boardWrap: { alignItems: 'center' },
  tail: { height: 162, backgroundColor: '#e9d9bd', width: '100%' },
  figure: { position: 'absolute', left: 0, top: 0, zIndex: 1 },
  overlay: { ...StyleSheet.absoluteFill, top: 80, zIndex: 2, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: '#271e3050' },
  dialog: { margin: 16, padding: 12, gap: 10, backgroundColor: '#fff5e1', borderRadius: 18 },
  message: { color: '#251e22', fontSize: 16 },
});
