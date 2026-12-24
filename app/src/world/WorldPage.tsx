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
import { Text } from '../design/components';
import { space } from '../design/tokens';
import { useDirection, useT } from '../i18n';
import { BackButton } from '../shell/chrome';
import { CHROME_BUTTON } from '../shell/chromeGeometry';
import { useDebugMode } from '../shell/debugMode';
import { useShell } from '../shell/ShellProvider';
import { ChatStandIn } from './ChatStandIn';
import type { EngineReport } from './check';
import { Cover } from './Cover';
import { doorColour, doorSpot, loadDoors, rememberDoor } from './door';
import { BAR_HEIGHT, DockView, type BarItem } from './DockView';
import { HerView } from './HerView';
import { forgetHome, homeOf } from './home';
import { makeKnock } from './knock';
import { PlaceView, onScreen, screenOf } from './PlaceView';
import { noPours, type Pours } from './pour';
import { usePowerSaving } from './power';
import { worldClock } from './sky';
import { Sparks } from './Sparks';
import { LIGHT_S, SLOP_PT, come, down, drag, giveUp, goTo, leave, letGo, up, useStage, type Tap } from './stage';
import { WorldPanel, type PanelSettings } from './WorldPanel';

const ROOMS = ['world-today', 'world-her'] as const;
/** Chat stands in the row so that the camera has a place to pass, but is not built yet. */
const COUNT = ROOMS.length + 1;
const BAR_SIDE = 20;
const BAR_BOTTOM = 14;
/** The light has the phone to itself this long; then the rest is made. */
const REST_AFTER_MS = 1000 * LIGHT_S + 100;

export default function WorldPage() {
  const saving = usePowerSaving();
  const [settings, setSettings] = useState<PanelSettings>({ picture: 'system', blur: true, response: 0.42, depth: 0.08, raised: true });
  const [again, setAgain] = useState<{ times: number; report: EngineReport | null }>({ times: 0, report: null });
  const [known, setKnown] = useState(false);
  useEffect(() => void loadDoors().then(() => setKnown(true)), []);
  const debug = useDebugMode();
  const t = useT();
  const safe = useSafeAreaInsets();
  if (!debug) return <View style={{ paddingTop: safe.top, padding: space.l }}><Text>{t('shell.memory_locked')}</Text></View>;
  // The first picture is already the right one (§5.7). For the end of the test everything is opened anew.
  return saving === undefined || !known ? <View style={{ flex: 1, backgroundColor: doorColour(ROOMS[0], !!saving, worldClock.read()) }} />
    : <World key={again.times} saving={saving} settings={settings} onSettings={setSettings} again={again.report} onAgain={(report) => {
      forgetHome();
      setAgain({ times: again.times + 1, report });
    }} />;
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
  const [home] = useState(() => homeOf(ROOMS, { ...around, saving }));
  // What was shown once needs no light to come on: it is covered only until the page has drawn it.
  const [known] = useState(() => home.places.every((p) => screenOf(p).there));
  const [covered, setCovered] = useState(true);
  const [told] = useState(() => ({
    tap: ({ place, id, x, y }: Tap) => home.tap(place, id, { x, y }),
    settled: (place: number) => void home.visit(place),
    lit: (ms: number) => {
      if (known) return setCovered(false);
      home.uncovered(ms);
      setTimeout(() => {
        setCovered(false);
        home.goOn();
      }, REST_AFTER_MS);
    },
  }));
  const stage = useStage(COUNT, told, ROOMS.length, known);
  const pours = useSharedValue<Pours>(noPours());

  useEffect(() => {
    const end = home.look((room, p) => setProblems((old) => [...old, `${room} ${p.code}: ${p.detail}`].slice(-5)), (i) => scheduleOnUI(giveUp, stage, i));
    if (known) home.goOn();
    void home.start(0);
    return () => {
      end();
      scheduleOnUI(leave, stage);
      scheduleOnUI(() => {
        'worklet';
        pours.get().jobs = [];
      });
    };
  }, [home, stage, known, pours]);
  useEffect(() => home.surround({ ...around, saving }), [home, around, saving]);
  useLayoutEffect(() => {
    stage.size.set({ w: width, h: height, B, count: COUNT, rtl });
    stage.feel.set({ response: settings.response, reduced, depth: reduced ? 0 : settings.depth });
  }, [stage, width, height, B, rtl, settings.response, settings.depth, reduced]);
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

  // The wall of a place that is not drawn yet, as it was the last time.
  const wallOf = (i: number) => doorColour(ROOMS[i], saving, hour);
  /** The cover is one colour from the first moment to the last. */
  const [cover] = useState(() => home.places[0].wall ?? wallOf(0));

  // What a finger can reach and where she stands, whenever a place shows something new.
  const spread = useCallback(() => {
    const seen = home.places.map(onScreen);
    stage.controls.set(seen.map((on) => on?.controls ?? []));
    stage.insets.set(seen.map((on) => (on ? (width - on.w * B) / 2 : 0)));
    const spots = home.places.map((p, i) => {
      const on = seen[i];
      if (on) return on.her && { x: (width - on.w * B) / 2 + on.her.x * B, y: on.her.y * B };
      return p.her ? { x: (width - p.her.of) / 2 + p.her.x, y: p.her.y } : p.shown ? null : doorSpot(p.id, saving, width);
    });
    home.places.forEach((p, i) => {
      // What is on show may still be the picture of before power saving was switched.
      const flat = !p.drawn?.scene;
      if (p.wall && p.shown) rememberDoor(p.id, flat, { wall: p.wall, hour: flat ? null : p.lit, her: spots[i] && { ...spots[i], width } });
    });
    scheduleOnUI(come, stage, [...spots, null]);
  }, [stage, home, width, B, saving]);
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
    if (stage.light.get() < 0) return;
    // A screen reader's or keyboard's way: it brings the place in front with it.
    scheduleOnUI(goTo, stage, place);
    home.tap(place, id, { x: 0, y: 0 });
  };
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar style="dark" />
      <GestureDetector gesture={gesture}>
        <View testID="world" collapsable={false} style={{ flex: 1, overflow: 'hidden', backgroundColor: wallOf(0) }}>
          <BlurTargetView ref={behind} onLayout={() => setReady(true)} style={StyleSheet.absoluteFill}>
            {home.places.map((place, i) => (
              <PlaceView key={place.id} place={place} index={i} stage={stage} pours={pours} wall={wallOf(i)} width={width} height={height} onActivate={activate(i)} onShown={spread} />
            ))}
            <ChatStandIn stage={stage} index={ROOMS.length} width={width} height={height} top={safe.top} />
            {covered ? <Cover stage={stage} place={0} colour={cover} B={B} width={width} height={height} /> : null}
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
