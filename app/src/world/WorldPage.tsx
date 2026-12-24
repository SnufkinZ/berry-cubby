/**
 * The world engine's prototype on the phone (docs/ui/design_world_engine.md
 * §7.3): two places with the user's real tasks, a lamp, a wooden fish and two
 * buttons, side by side under one camera, with the look of the motion sample.
 * It is reached in debug mode and leaves the rest of the app as it is.
 */
import { BlurTargetView } from 'expo-blur';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react';
import { PixelRatio, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureDetector, GestureHandlerRootView, GestureStateManager, usePanGesture } from 'react-native-gesture-handler';
import { useFrameCallback, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { blockPt } from '../blocks/grid';
import { CALM_CABIN } from '../blocks/packs/calmCabin';
import { Text } from '../design/components';
import { space } from '../design/tokens';
import { useDirection, useT } from '../i18n';
import { BackButton } from '../shell/chrome';
import { CHROME_BUTTON } from '../shell/chromeGeometry';
import { useDebugMode } from '../shell/debugMode';
import { useShell } from '../shell/ShellProvider';
import { ChatStandIn } from './ChatStandIn';
import type { EngineReport } from './check';
import { BAR_HEIGHT, DockView, type BarItem } from './DockView';
import { HerView } from './HerView';
import { Home } from './home';
import { makeKnock } from './knock';
import { PlaceView } from './PlaceView';
import { noPours, type Pours } from './pour';
import { usePowerSaving } from './power';
import { worldClock } from './sky';
import { Sparks } from './Sparks';
import { SLOP_PT, come, down, drag, goTo, letGo, up, useStage, type Tap } from './stage';
import { WorldPanel, type PanelSettings } from './WorldPanel';

const ROOMS = ['world-today', 'world-her'] as const;
/** The bare wall of a place, for the moments before its picture is there. */
const WALLS = { 'world-today': CALM_CABIN.materials.planks.colours.birch.base, 'world-her': CALM_CABIN.materials.planks.colours.cherry.base };
/** Chat stands in the row so that the camera has a place to pass, but is not built yet. */
const COUNT = ROOMS.length + 1;
const BAR_SIDE = 20;
const BAR_BOTTOM = 14;

export default function WorldPage() {
  const saving = usePowerSaving();
  const [settings, setSettings] = useState<PanelSettings>({ picture: 'system', blur: true, response: 0.42, depth: 0.08, raised: true });
  const [again, setAgain] = useState<{ times: number; report: EngineReport | null }>({ times: 0, report: null });
  const debug = useDebugMode();
  const t = useT();
  const safe = useSafeAreaInsets();
  if (!debug) return <View style={{ paddingTop: safe.top, padding: space.l }}><Text>{t('shell.memory_locked')}</Text></View>;
  // The first picture is already the right one (§5.7). For the end of the test everything is opened anew.
  return saving === undefined ? <View style={{ flex: 1, backgroundColor: WALLS['world-today'] }} />
    : <World key={again.times} saving={saving} settings={settings} onSettings={setSettings} again={again.report} onAgain={(report) => setAgain({ times: again.times + 1, report })} />;
}

function World({ saving: systemSaving, settings, onSettings, again, onAgain }: {
  saving: boolean; settings: PanelSettings; onSettings: (s: PanelSettings) => void; again: EngineReport | null; onAgain: (report: EngineReport) => void;
}) {
  const t = useT();
  const { herName } = useShell();
  const safe = useSafeAreaInsets();
  const { width, height, scale } = useWindowDimensions();
  const rtl = useDirection() === 'rtl';
  const reduced = useReducedMotion();
  const B = blockPt(PixelRatio.get());
  const hour = useSyncExternalStore(worldClock.subscribe, worldClock.read, worldClock.read);
  const saving = settings.picture === 'system' ? systemSaving : settings.picture === 'flat';

  const around = useMemo(() => ({
    rows: Math.ceil(height / B),
    chromeTop: Math.ceil((safe.top + CHROME_BUTTON + space.s) / B),
    chromeBottom: Math.ceil((safe.bottom + BAR_BOTTOM + BAR_HEIGHT + space.m) / B),
    // With reduced motion nothing glides past anything.
    depth: settings.depth > 0 && !reduced,
  }), [height, B, safe.top, safe.bottom, settings.depth, reduced]);
  const [problems, setProblems] = useState<string[]>([]);
  const [home] = useState(() => new Home(ROOMS, { ...around, saving }, (room, p) => setProblems((old) => [...old, `${room} ${p.code}: ${p.detail}`].slice(-5))));
  const [told] = useState(() => ({
    tap: ({ place, id, x, y }: Tap) => home.tap(place, id, { x, y }),
    settled: (place: number) => void home.visit(place),
  }));
  const stage = useStage(COUNT, told);
  const pours = useSharedValue<Pours>(noPours());

  useEffect(() => {
    void home.start(0);
    return () => home.close();
  }, [home]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else home.surround({ ...around, saving });
  }, [home, around, saving]);
  useLayoutEffect(() => {
    stage.size.set({ w: width, B, count: COUNT, rtl });
    stage.feel.set({ response: settings.response, reduced, depth: reduced ? 0 : settings.depth });
  }, [stage, width, B, rtl, settings.response, settings.depth, reduced]);
  useEffect(() => {
    let mine: Awaited<ReturnType<typeof makeKnock>> = null, gone = false;
    void makeKnock().then((knock) => {
      if (gone) return knock?.close();
      mine = knock;
      stage.knock.set(knock && { native: knock.native, play: knock.play });
    });
    return () => {
      gone = true;
      stage.knock.set(null);
      mine?.close();
    };
  }, [stage]);

  // What a finger can reach and where she stands, whenever a place shows something new.
  const spread = useCallback(() => {
    stage.controls.set(home.places.map((p) => p.shown?.controls ?? []));
    const insets = home.places.map((p) => (p.shown ? (width - p.shown.w * B) / 2 : 0));
    stage.insets.set(insets);
    stage.spots.set([...home.places.map((p, i) => {
      const her = p.shown?.her;
      return her ? { x: insets[i] + her.x * B, y: her.y * B } : null;
    }), null]);
    scheduleOnUI(come, stage);
  }, [stage, home, width, B]);
  useEffect(() => {
    spread();
    const stops = home.places.map((p) => p.subscribe(spread));
    return () => stops.forEach((stop) => stop());
  }, [home, spread]);

  const { own } = stage;
  // The frames as this thread sees them, for where the system keeps no record of its own.
  const counting = useFrameCallback(({ timestamp }) => {
    own.get().answers?.ticks.push(timestamp);
  }, false);

  const gesture = usePanGesture({
    activeOffsetX: [-SLOP_PT, SLOP_PT],
    failOffsetY: [-SLOP_PT, SLOP_PT],
    maxPointers: 1,
    onTouchesDown: (e) => {
      'worklet';
      const touch = e.changedTouches[0];
      if (touch && down(stage, touch.id, touch.x, touch.y)) GestureStateManager.activate(e.handlerTag);
    },
    onActivate: (e) => {
      'worklet';
      if (own.get().finger?.mode === 'none') drag(stage, e.x);
    },
    onTouchesMove: (e) => {
      'worklet';
      const f = own.get().finger, touch = e.changedTouches.find((c) => c.id === f?.id);
      if (!f || !touch) return;
      if (f.mode === 'camera') drag(stage, touch.x);
      else if (Math.hypot(touch.x - f.x, touch.y - f.y) > SLOP_PT) letGo(stage);
    },
    onTouchesUp: (e) => {
      'worklet';
      const f = own.get().finger, touch = e.changedTouches.find((c) => c.id === f?.id);
      if (touch) up(stage, touch.x, touch.y, false);
    },
    // A scroll, the system or a second finger took it. After a lift there is nothing left to end.
    onFinalize: () => {
      'worklet';
      const f = own.get().finger;
      if (f) up(stage, f.x, f.y, true);
    },
  });

  const behind = useRef<ComponentRef<typeof View>>(null);
  // The glass looks for what is behind it once, so it comes after that is there.
  const [ready, setReady] = useState(false);
  const items = useMemo<BarItem[]>(() => [
    { icon: 'sun', label: t('shell.today') }, { icon: 'heart', label: t('shell.her_room', { name: herName }) }, { icon: 'chat', label: t('shell.chat') },
  ], [t, herName]);
  const activate = (place: number) => (id: string) => {
    // A screen reader's or keyboard's way: it brings the place in front with it.
    scheduleOnUI(goTo, stage, place);
    home.tap(place, id, { x: 0, y: 0 });
  };
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar style="dark" />
      <GestureDetector gesture={gesture}>
        <View testID="world" collapsable={false} style={{ flex: 1, overflow: 'hidden', backgroundColor: WALLS['world-today'] }}>
          <BlurTargetView ref={behind} onLayout={() => setReady(true)} style={StyleSheet.absoluteFill}>
            {home.places.map((place, i) => (
              <PlaceView key={place.id} place={place} index={i} stage={stage} pours={pours} wall={WALLS[ROOMS[i]]} width={width} height={height} onActivate={activate(i)} />
            ))}
            <ChatStandIn stage={stage} index={ROOMS.length} width={width} height={height} top={safe.top} />
            <HerView stage={stage} B={B} hour={hour} saving={saving} />
            <Sparks stage={stage} B={B} />
          </BlurTargetView>
        </View>
      </GestureDetector>
      <View pointerEvents="box-none" style={{ position: 'absolute', left: BAR_SIDE, bottom: safe.bottom + BAR_BOTTOM }}>
        <DockView stage={stage} items={items} width={Math.round(width - 2 * BAR_SIDE)} blur={settings.blur && ready} raised={settings.raised} behind={Platform.OS === 'android' ? behind : undefined} />
      </View>
      <BackButton />
      <WorldPanel home={home} stage={stage} counting={counting} settings={settings} onSettings={onSettings} again={again} onAgain={onAgain} saving={saving} problems={problems} scale={scale} />
    </GestureHandlerRootView>
  );
}
