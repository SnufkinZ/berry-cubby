/**
 * Her home (docs/ui/design_world_engine.md, docs/ui/design_navigation.md §5.2–5.6): the dock rooms
 * and Chat side by side under one camera, she in front of them, and the bar. It is the page at the
 * bottom of the stack and stays there; only the place in front changes.
 */
import { BlurTargetView } from 'expo-blur';
import { StatusBar } from 'expo-status-bar';
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, Keyboard, Modal, PixelRatio, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureDetector, GestureHandlerRootView, GestureStateManager, useLongPressGesture, usePanGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, { useAnimatedReaction, useAnimatedStyle, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { blockPt } from '../blocks/grid';
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import { Text } from '../design/components';
import { Icon } from '../design/icons';
import { useTheme } from '../design/theme';
import { radius, shadow, space } from '../design/tokens';
import { useDirection, useT } from '../i18n';
import { useWallPages } from '../music/wallPlayback';
import type { Segment } from '../protocol';
import { PageSettings } from '../render/blocks/pageSettings';
import { createStatusBand } from '../render/blocks/statusBand';
import type { RoomContextValue } from '../render/context';
import { columnWidth } from '../render/layout/RoomFrame';
import { useSegments } from '../render/segments';
import { Cover } from '../world/Cover';
import { beginDoubt, endDoubt, hiddenBy } from '../world/doubt';
import { doorColour, doorSpot, loadDoors, rememberDoor } from '../world/door';
import { DockView, type BarItem } from '../world/DockView';
import type { Spot } from '../world/figure';
import { HerView } from '../world/HerView';
import { firstOpening, forgetHome, homeOf, type Home } from '../world/home';
import { DEPTHS, loadHomeLook, useHomeLook } from '../world/look';
import type { Place } from '../world/place';
import { onScreen, PlaceView, screenOf, type PlaceHandle } from '../world/PlaceView';
import { noPours, type Pours } from '../world/pour';
import { usePowerSaving } from '../world/power';
import { worldClock } from '../world/sky';
import { carry, come, down, drag, giveUp, goTo, HER_WIDE, leave, letGo, LIGHT_S, rest, SLOP_PT, up, useStage, type Stage, type Tap } from '../world/stage';
import { BlockTopBand } from './BlockTopBand';
import { atPointer, bodyBox, PEEK_WIDTH, stepBody, type Band, type BodyAction, type BodyPlacement, type BodyState } from './body';
import { BodyGestureArea } from './BodyGestureArea';
import { finishBuilds, pageBuild, useBuildFocus, useBuildMarks } from './builds';
import { HEADER_ROW, useBottomInset } from './chrome';
import { CHROME_BUTTON, coveredBlocks, DOCK_GAP } from './chromeGeometry';
import { MAX_DOCK_SLOTS, ROOMS, WORLD } from './config';
import { besideWork } from './her';
import { link, rootOf, sourceFor, wallTapFor } from './homeSource';
import { forgetPages, preparePage } from './PlacePage';
import { roomRoot } from './navigation';
import { dockSlots, useRegistry } from './registry';
import { roomHistory, roomUsesBlocks } from './roomHistory';
import { dockKey } from './routes';
import { ChatPage, RoomPage } from './screens';
import { useShell } from './ShellProvider';
import { tested } from './tested';
import { told, useTold } from './told';

/** The light has the phone to itself this long; then the rest is made. */
const REST_AFTER_MS = 1000 * LIGHT_S + 100;
/** A build that shows nothing of itself is over after this long. */
const BUILD_WAIT_MS = 2500;
/** Seconds the camera takes most of its way in. */
const RESPONSE = 0.42;
/** So many pages of the room in front are drawn ahead, this long after the user came. */
const AHEAD = 3, AHEAD_AFTER_MS = 1500;
/** Let go of this near to where the page has her, she stands there again. */
const PUT_BACK_PT = 48;

const builds = (room: string) => pageBuild(room, rootOf(room));

export default function HomeScreen() {
  const shell = useShell();
  const saving = usePowerSaving();
  const [known, setKnown] = useState(false);
  useEffect(() => void Promise.all([loadDoors(), loadHomeLook()]).then(() => setKnown(true)), []);
  useRegistry();
  const slots = dockSlots().slice(0, MAX_DOCK_SLOTS).filter((d) => !!WORLD.rooms[d.room]);
  const base = shell.stack[0]?.entry, first = base?.kind === 'room' ? base.room : WORLD.home;
  // The speed test opens it anew: then nothing of the last one is left.
  const [opened, setOpened] = useState({ times: 0, shelved: true });
  useEffect(() => {
    tested.reopen = (kept) => {
      forgetHome();
      forgetPages();
      setOpened(({ times }) => ({ times: times + 1, shelved: kept }));
    };
    return () => { tested.reopen = null; };
  }, []);
  const row = [...slots.map((s) => s.room), opened.times].join('\n');
  // A browser gives back the surfaces of the old row only once that is gone; the new one comes after it.
  const [cleared, setCleared] = useState(row);
  useEffect(() => {
    if (cleared === row) return;
    const id = requestAnimationFrame(() => setCleared(row));
    return () => cancelAnimationFrame(id);
  }, [cleared, row]);
  // The first picture is already the right one (§5.7).
  if (saving === undefined || !known || !shell.ready || !slots.length || (Platform.OS === 'web' && cleared !== row)) return <View style={{ flex: 1, backgroundColor: doorColour(first, !!saving, worldClock.read()) }} />;
  return <World key={row} rooms={slots.map((s) => s.room)} saving={saving} shelved={opened.shelved} />;
}

function World({ rooms: given, saving, shelved }: { rooms: string[]; saving: boolean; shelved: boolean }) {
  const [rooms] = useState(given);
  const count = rooms.length + 1;
  const shell = useShell();
  const t = useT();
  const safe = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const rtl = useDirection() === 'rtl';
  const reduced = useReducedMotion();
  const { pack, shaderPack } = useContext(PageSettings);
  const shader = shaderPack ?? WARM_CABIN_SHADER;
  const { depth, raised } = useHomeLook();
  const B = blockPt(PixelRatio.get());
  const hour = useSyncExternalStore(worldClock.subscribe, worldClock.read, worldClock.read);

  // ── where the user is ─────────────────────────────────────────────────────
  const base = shell.stack[0]?.entry;
  const front = base?.kind === 'chat' ? rooms.length : Math.max(0, rooms.indexOf(base?.kind === 'room' ? base.room : ''));
  const here = shell.onBase;
  const now = useRef({ shell, front });
  useLayoutEffect(() => { now.current = { shell, front }; });

  const chrome = useMemo(() => coveredBlocks(safe.top, safe.bottom, true, 0, B), [safe.top, safe.bottom, B]);
  const around = useMemo(() => ({
    rows: Math.ceil(height / B), chromeTop: chrome.top, chromeBottom: chrome.bottom, saving,
    // With reduced motion nothing glides past anything, and nothing moves by itself.
    // A browser has only a few drawing surfaces to give, too few for the layers of many rooms.
    depth: DEPTHS[depth] > 0 && !reduced && (Platform.OS !== 'web' || rooms.length < 3), calm: reduced,
  }), [height, B, chrome, saving, depth, reduced, rooms.length]);
  const [home] = useState(() => homeOf(rooms, around, sourceFor(pack, shader), shelved));
  // What was shown once needs no light to come on: it is covered only until the page has drawn it.
  const [known] = useState(() => home.places.some((p) => screenOf(p).there));
  const [covered, setCovered] = useState(true);
  const [begun, setBegun] = useState(known);
  const [handles] = useState(() => rooms.map((): { current: PlaceHandle | null } => ({ current: null })));

  // ── her ───────────────────────────────────────────────────────────────────
  const bottom = height - useBottomInset(true);
  const top = safe.top + Math.max(HEADER_ROW, CHROME_BUTTON);
  const band = useMemo<Band>(() => ({ width, top, bottom, rtl }), [width, top, bottom, rtl]);
  const { body } = shell;
  const bodies = useSyncExternalStore(body.subscribe, () => JSON.stringify(rooms.map((room) => body.state(room))));
  const states = useMemo(() => JSON.parse(bodies) as BodyState[], [bodies]);
  const pins = useMemo(() => states.map((s) => s.pinned), [states]);
  const work = useBuildFocus(rooms[front] ?? '');
  /** In a room of hers she stands where she drew herself. */
  const free = useCallback((i: number) => !!rooms[i] && ROOMS[rooms[i]]?.kind !== 'her', [rooms]);
  /** Where she was put. Until then, and where she was put back, she stands where the page has her, if it does. */
  const placed = useCallback((i: number, drawn: boolean): Spot | null => {
    if (!free(i)) return null;
    const beside = i === front && work && !states[i].pinned && !reduced ? besideWork(work, band) : undefined;
    if (drawn && !beside && states[i].movedBy === 'default' && !states[i].pinned) return null;
    return spotOf(beside ?? states[i].placement, band, HER_WIDE * B);
  }, [free, front, work, states, reduced, band, B]);
  /** Where she stands on a page, in points of the screen. */
  const drawnAt = useCallback((i: number): Spot | null => {
    const p = home.places[i], on = onScreen(p);
    if (on) return on.her && { x: (width - on.w * B) / 2 + on.her.x * B, y: on.her.y * B };
    return p.her && { x: (width - p.her.of) / 2 + p.her.x, y: p.her.y };
  }, [home, width, B]);

  const [menu, setMenu] = useState(false);
  const scrolled = useRef<(place: number) => number>(() => 0);
  const herRef = useRef<Stage['told']['her']>(() => undefined);
  useLayoutEffect(() => {
    herRef.current = (what, place, x, y) => {
      const room = rooms[place];
      if (what === 'tap') shell.showDialog();
      if (!room || !free(place)) return;
      if (what === 'hold') setMenu(true);
      // Moving her ends her build at once.
      if (what === 'lift') finishBuilds();
      if (what === 'drop') {
        const own = drawnAt(place), half = (HER_WIDE * B) / 2;
        const back = own && Math.hypot(own.x + half - x, own.y - scrolled.current(place) + half - y) < PUT_BACK_PT;
        if (back) body.putBack(room);
        else body.drag(room, atPointer({ x, y }, band, true));
      }
    };
  });
  const [calls] = useState(() => ({
    tap: ({ place, id, x, y }: Tap) => {
      const on = onScreen(home.places[place]), control = on?.controls.find((c) => c.id === id);
      if (!on || !control) return;
      if (on.nodes.get(id)?.type === 'input') return void handles[place].current?.focus(id);
      home.tap(place, id, on.tapped(id, x + control.origin.x, y + control.origin.y));
    },
    settled: (place: number) => {
      const { shell: s, front: was } = now.current;
      if (place !== was) {
        Keyboard.dismiss();
        s.dockTap(rooms[place] ?? 'chat');
      }
      void home.visit(place);
    },
    lit: (ms: number) => {
      setBegun(true);
      if (known) return setCovered(false);
      home.uncovered(ms);
      setTimeout(() => {
        setCovered(false);
        home.goOn();
      }, REST_AFTER_MS);
    },
    her: (what: 'tap' | 'hold' | 'lift' | 'drop', place: number, x: number, y: number) => herRef.current(what, place, x, y),
    hold: (place: number, x: number, y: number) => handles[place]?.current?.hold(x, y),
    letGo: () => handles.forEach((h) => h.current?.letGo()),
  }));
  const [veils] = useState(() => home.places.map((p) => { const { doubt, whole } = screenOf(p); return { doubt, whole }; }));
  const stage = useStage(count, calls, rooms.length, known, front, veils);
  const pours = useSharedValue<Pours>(noPours());
  useLayoutEffect(() => { scrolled.current = (place) => stage.scrolls[place].get(); }, [stage]);

  // ── places the engine does not draw, or not now ───────────────────────────
  const [failed, setFailed] = useState<ReadonlySet<number>>(() => new Set(home.failures));
  const marks = useBuildMarks();
  const [arranging, setArranging] = useState(false);
  if (arranging && !here) setArranging(false);
  const workRef = useRef(work);
  useLayoutEffect(() => { workRef.current = work; });
  const [building, setBuilding] = useState<string | null>(null);
  const waiting = here && front < rooms.length && marks.has(rooms[front]) && !!builds(rooms[front]).peek();
  if (waiting && building !== rooms[front]) setBuilding(rooms[front]);
  const built = useCallback(() => {
    // What she made is on the still picture first; then the live page can go.
    const i = home.places.findIndex((p) => p.id === building);
    void (home.places[i]?.untilSeen() ?? Promise.resolve()).then(() => setBuilding((old) => (old === building ? null : old)));
  }, [home, building]);
  useEffect(() => {
    if (building === null) return;
    const timer = setTimeout(() => { if (!workRef.current) built(); }, BUILD_WAIT_MS);
    return () => clearTimeout(timer);
  }, [building, built]);
  // What waited to be seen has begun to play, over the place that gets its picture now.
  const marked = useRef(marks);
  useEffect(() => {
    const before = marked.current;
    marked.current = marks;
    for (const room of rooms) if (before.has(room) && !marks.has(room)) home.again(room);
  }, [home, rooms, marks]);

  // ── her home ──────────────────────────────────────────────────────────────
  const { openDock, report } = shell;
  useEffect(() => {
    link.open = openDock;
    // What a place that is not in view shows may be outdated: nobody comes upon it until it is not.
    const doubt = (i: number, on: boolean, turn: number) => scheduleOnUI((value, at) => {
      'worklet';
      if (on) beginDoubt(value, Math.abs(at.get() - i) < 1, turn);
      else endDoubt(value, turn);
    }, veils[i].doubt, stage.at);
    const end = home.look(report, (i) => {
      setFailed(new Set(home.failures));
      if (i >= 0) scheduleOnUI(giveUp, stage, i);
    }, doubt);
    // A room new in the row holds up nobody.
    if (known) {
      home.places.forEach((p, i) => { if (!screenOf(p).there) scheduleOnUI(giveUp, stage, i); });
      home.goOn();
    }
    void home.start(Math.min(now.current.front, rooms.length - 1));
    const changed = roomHistory.onChange((room) => home.changed(room));
    return () => {
      changed();
      end();
      scheduleOnUI(leave, stage);
      scheduleOnUI(() => {
        'worklet';
        pours.get().jobs = [];
      });
    };
  }, [home, stage, veils, known, pours, report, openDock, rooms]);
  useEffect(() => home.surround(around), [home, around]);
  // The page is not mounted anew for another language or text size, so it is told.
  const wording = useSegments();
  useEffect(() => home.refresh(), [home, wording, fontScale, width]);
  useLayoutEffect(() => {
    stage.size.set({ w: width, h: height, B, count, rtl });
    stage.feel.set({ response: RESPONSE, reduced, depth: reduced ? 0 : DEPTHS[depth] });
  }, [stage, width, height, B, count, rtl, depth, reduced]);
  // The place in front changed some other way than by the camera: back, or a room that left the bar.
  useEffect(() => scheduleOnUI((s, to) => {
    'worklet';
    if (s.goal.get() !== to && !s.own.get().finger) goTo(s, to);
  }, stage, front), [stage, front]);
  useEffect(() => home.places.forEach((p, i) => p.attend(here && begun && i === front)), [home, here, begun, front]);
  const lastTop = useRef(shell.scrollTopToken);
  useEffect(() => {
    if (lastTop.current !== shell.scrollTopToken) handles[now.current.front]?.current?.top();
    lastTop.current = shell.scrollTopToken;
  }, [shell.scrollTopToken, handles]);

  /** Whether a place is a live page now, and since the start or only for a while. */
  const liveOf = (i: number): 'always' | 'now' | null => {
    const room = rooms[i];
    if (!roomUsesBlocks(room) || failed.has(i) || shell.sessionFor(room)?.isSuspended()) return 'always';
    return i === front && ((arranging && here) || building === room) ? 'now' : null;
  };
  const live = rooms.map((_, i) => liveOf(i)), liveKey = live.join();
  // A live page takes its own touches once it can be seen.
  const [ready, setReady] = useState<string | null>(null);
  const hostedNow = live.map((l, i) => l === 'always' || (l === 'now' && ready === rooms[i])), hostedKey = hostedNow.join();
  if (ready !== null && live[rooms.indexOf(ready)] !== 'now') setReady(null);
  useEffect(() => {
    stage.hosted.set([...hostedKey.split(',').map((h) => h === 'true'), true]);
  }, [stage, hostedKey]);
  useEffect(() => {
    // Nothing of a place that is a live page is waited for.
    liveKey.split(',').forEach((l, i) => { if (l === 'always') scheduleOnUI(giveUp, stage, i); });
  }, [stage, liveKey]);

  // The pages the user may open from here are drawn before anyone asks, one after the other, when all else is done.
  useEffect(() => {
    if (!here || covered || front >= rooms.length) return;
    let gone = false;
    const timer = setTimeout(async () => {
      const room = rooms[front];
      await home.places[front]?.settled();
      for (const page of (WORLD.rooms[room]?.pages ?? []).slice(1, 1 + AHEAD)) {
        if (gone || !roomUsesBlocks(room)) return;
        await preparePage(room, page, { ...around, depth: false, chromeBottom: coveredBlocks(safe.top, safe.bottom, false, 0, B).bottom }, pack, shader, Platform.OS !== 'web').catch(() => undefined);
      }
    }, AHEAD_AFTER_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [here, covered, front, rooms, home, around, safe.top, safe.bottom, B, pack, shader]);

  useEffect(() => {
    const mine = { home, stage, view: { top: chrome.top * B, bottom }, saving, start: firstOpening };
    tested.home = mine;
    return () => { if (tested.home === mine) tested.home = null; };
  }, [home, stage, chrome.top, B, bottom, saving]);

  // What a finger can reach and where she stands, whenever a place shows something new.
  const [standing] = useState(() => told<readonly (Spot | null)[]>([]));
  const at = useTold(standing);
  const spread = useCallback(() => {
    const seen = home.places.map(onScreen);
    stage.controls.set(seen.map((on) => on?.controls ?? []));
    stage.insets.set(seen.map((on) => (on ? (width - on.w * B) / 2 : 0)));
    const spots = home.places.map((p, i): Spot | null => {
      const own = drawnAt(i);
      // A page that is not known yet may have her on it: she waits where she stood the last time.
      const before = own || p.shown ? null : doorSpot(p.id, saving, width);
      return placed(i, !!own || (!!before && !before.fixed)) ?? own ?? before;
    });
    home.places.forEach((p, i) => {
      // What is on show may still be the picture of before power saving was switched.
      const flat = !p.drawn?.scene;
      if (p.wall && p.drawn) rememberDoor(p.id, flat, { wall: p.wall, hour: flat ? null : p.lit, her: spots[i] && { ...spots[i], width } });
    });
    stage.hers.set({ there: !shell.dialogOpen && !shell.keyboardUp && here, loose: spots.map((s, i) => !!s && free(i) && !states[i].pinned) });
    scheduleOnUI(come, stage, [...spots, null]);
    standing.set(spots);
  }, [stage, home, width, B, saving, placed, drawnAt, free, states, standing, here, shell.dialogOpen, shell.keyboardUp]);
  useEffect(() => {
    spread();
    const stops = home.places.map((p) => p.subscribe(spread));
    return () => stops.forEach((stop) => stop());
  }, [home, spread]);

  const spotHere = free(front) ? at[front] ?? null : null;

  // ── fingers ───────────────────────────────────────────────────────────────
  const { own } = stage;
  const pan = usePanGesture({
    activeOffsetX: [-SLOP_PT, SLOP_PT],
    failOffsetY: [-SLOP_PT, SLOP_PT],
    maxPointers: 1,
    enabled: !arranging,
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
      if (f.mode === 'her') carry(stage, touch.x, touch.y);
      else if (f.mode === 'camera') drag(stage, touch.x);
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
  const long = useLongPressGesture({
    minDuration: 500, maxDistance: SLOP_PT, enabled: !arranging,
    onActivate: () => {
      'worklet';
      rest(stage);
    },
  });
  const gesture = useSimultaneousGestures(pan, long);

  // ── what is drawn ─────────────────────────────────────────────────────────
  // The wall of a place that is not drawn yet, as it was the last time.
  const wallOf = (i: number) => doorColour(rooms[i], saving, hour);
  /** The cover is one colour from the first moment to the last. */
  const [coverOf] = useState(() => ({ place: Math.min(front, rooms.length - 1), colour: home.places[Math.min(front, rooms.length - 1)].wall ?? wallOf(Math.min(front, rooms.length - 1)) }));
  const behind = useRef<ComponentRef<typeof View>>(null);
  // The glass looks for what is behind it once, so it comes after that is there.
  const [laid, setLaid] = useState(false);
  const clear = useTransparencyAllowed();
  const items = useMemo<BarItem[]>(() => [
    ...dockSlots().filter((d) => rooms.includes(d.room)).map((d): BarItem => {
      const label = shell.text(d.label), mark = marks.has(d.room) ? 'built' as const : undefined;
      return { icon: d.icon as BarItem['icon'], art: d.art, label, spoken: mark ? t('shell.dock_built', { label, name: shell.herName }) : label, mark };
    }),
    { icon: 'chat', label: t('shell.chat'), spoken: shell.unread ? t('shell.dock_unread', { label: t('shell.chat'), name: shell.herName }) : t('shell.chat'), mark: shell.unread ? 'unread' : undefined },
  ], [rooms, marks, shell, t]);
  const activate = (place: number) => (id: string) => {
    if (stage.light.get() < 0 || hiddenBy(veils[place])) return;
    if (onScreen(home.places[place])?.nodes.get(id)?.type === 'input') return void handles[place].current?.focus(id);
    // A screen reader's or keyboard's way: it brings the place in front with it.
    scheduleOnUI(goTo, stage, place);
    home.tap(place, id, { x: 0, y: 0 });
  };
  const barWidth = Math.round(columnWidth(width) - 2 * space.m);
  const toggle = () => setArranging((on) => !on);
  return (
    <GestureHandlerRootView testID={here ? 'active-room-page' : undefined} style={{ flex: 1 }}>
      <GestureDetector gesture={gesture}>
        <View testID="world" collapsable={false} style={{ flex: 1, overflow: 'hidden', backgroundColor: wallOf(Math.min(front, rooms.length - 1)) }}>
          <BlurTargetView ref={behind} onLayout={() => setLaid(true)} style={StyleSheet.absoluteFill}>
            {home.places.map((place, i) => (
              <Room key={place.id} home={home} place={place} index={i} stage={stage} pours={pours} pack={pack} wall={wallOf(i)} width={width} height={height}
                front={here && i === front} chrome={chrome} handle={handles[i]} onActivate={activate(i)} onShown={spread}
                over={live[i] ? (
                  <Over key={live[i]} shown={hostedNow[i]}>
                    <RoomPage home itemKey={dockKey(roomRoot(place.id))} entry={roomRoot(place.id)} arranging={i === front && arranging} onArrange={toggle}
                      onReady={() => setReady(place.id)} onBuilt={building === place.id ? built : undefined} />
                  </Over>
                ) : undefined} />
            ))}
            <Beside stage={stage} index={rooms.length} front={here && front === rooms.length}>
              {begun ? <ChatPage home itemKey={dockKey({ kind: 'chat' })} /> : null}
            </Beside>
            {covered ? <Cover stage={stage} place={coverOf.place} colour={coverOf.colour} B={B} width={width} height={height} /> : null}
            <HerView stage={stage} B={B} hour={hour} saving={saving} pack={pack} shader={shader} hidden={shell.dialogOpen || shell.keyboardUp} pins={pins} pin={<PinMark />} />
          </BlurTargetView>
          {front < rooms.length && here && !shell.dialogOpen && !shell.keyboardUp ? (
            <Companion room={rooms[front]} state={states[front]} band={band} wide={HER_WIDE * B} spot={spotHere} onMenu={() => setMenu(true)} />
          ) : null}
        </View>
      </GestureDetector>
      {rooms.map((room, i) => roomUsesBlocks(room) ? (
        <Beside key={room} stage={stage} index={i} front={here && i === front} open>
          <Bands room={room} place={home.places[i]} stage={stage} index={i} front={here && i === front} width={width} chrome={chrome} block={B}
            arranging={i === front && arranging} onArrange={toggle} lit={begun} />
        </Beside>
      ) : null)}
      {here && front === rooms.length ? <StatusBar style="dark" /> : null}
      <View pointerEvents="box-none" aria-hidden={!here} style={{ position: 'absolute', alignSelf: 'center', bottom: safe.bottom + DOCK_GAP }}>
        <DockView stage={stage} items={items} selected={front} pack={pack} width={barWidth} blur={laid && clear} raised={raised} behind={Platform.OS === 'android' ? behind : undefined}
          onAgain={() => shell.dockTap(rooms[front] ?? 'chat')} />
      </View>
      {rooms.map((room) => <Walls key={room} room={room} home={home} />)}
      {menu && front < rooms.length ? <PinMenu pinned={states[front].pinned} onClose={() => setMenu(false)} onPin={() => body.pin(rooms[front], !states[front].pinned)} /> : null}
    </GestureHandlerRootView>
  );
}

/** Where a placement of hers is, for a figure as wide as she is here: at an edge a part of her peeks in. */
function spotOf(placement: BodyPlacement, band: Band, wide: number): Spot {
  const box = bodyBox(placement, band), y = box.top + box.height - wide;
  if (!('edge' in placement)) return { x: box.left + (box.width - wide) / 2, y, fixed: true };
  const left = (placement.edge === 'start') !== band.rtl;
  return { x: left ? PEEK_WIDTH - wide : band.width - PEEK_WIDTH, y: box.top + (box.height - wide) / 2, fixed: true };
}

/** Something that stands at a place of the row and goes with it. */
function Beside({ stage, index, front, open, children }: { stage: Stage; index: number; front: boolean; /** Touches beside its children go through. */ open?: boolean; children: ReactNode }) {
  const { at, size } = stage;
  const moved = useAnimatedStyle(() => {
    const { w, rtl } = size.get(), d = index - at.get();
    return { transform: [{ translateX: (rtl ? -d : d) * w }], opacity: Math.abs(d) < 1 ? 1 : 0 };
  }, [index]);
  return (
    <Animated.View pointerEvents={open ? 'box-none' : 'auto'} aria-hidden={!front} importantForAccessibility={front ? 'auto' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, moved]}>{children}</Animated.View>
  );
}

/** A live page over the picture. Until it has drawn itself the picture stays. */
function Over({ shown, children }: { shown: boolean; children: ReactNode }) {
  return <View pointerEvents={shown ? 'auto' : 'none'} style={[StyleSheet.absoluteFill, { opacity: shown ? 1 : 0 }]}>{children}</View>;
}

/** One dock room: its place, followed by the live room as soon as that is open. */
function Room({ home, chrome, handle, front, ...rest }: Omit<Parameters<typeof PlaceView>[0], 'room' | 'instance' | 'handle'> & {
  home: Home; chrome: { top: number; bottom: number }; handle: { current: PlaceHandle | null };
}) {
  const shell = useShell();
  const t = useT();
  const { id } = rest.place;
  const session = shell.sessionFor(id), instance = shell.instanceFor(dockKey(roomRoot(id)));
  useEffect(() => {
    if (!session || !instance) return;
    session.setChrome(instance, chrome);
    home.live(id, { session, instance });
  }, [home, id, session, instance, chrome]);
  const room = useMemo<RoomContextValue | null>(() => session && {
    store: session.store, kind: ROOMS[id]?.kind ?? 'app', report: session.report, dev: __DEV__, channel: session.channel,
    wallTap: wallTapFor(id, (title) => t('shell.music_wall', { title })),
  }, [session, id, t]);
  return <PlaceView {...rest} front={front} room={room} instance={instance} handle={handle} />;
}

/** The bands over a block room (navigation §5.10), and the colour of the status bar's icons over it. */
const Bands = memo(function Bands({ room, place, stage, index, front, width, chrome, block, arranging, onArrange, lit }: {
  room: string; place: Place; stage: Stage; index: number; front: boolean; width: number; chrome: { top: number; bottom: number }; block: number;
  arranging: boolean; onArrange: () => void; lit: boolean;
}) {
  const shell = useShell();
  const safe = useSafeAreaInsets();
  const seg = useSegments();
  const shown = useSyncExternalStore(place.subscribe, () => place.shown, () => place.shown);
  const drawn = place.drawn, rows = Math.max(1, Math.ceil(safe.top / block) || chrome.top), wide = shown?.w ?? 0;
  const [style, setStyle] = useState<'light' | 'dark'>('dark');
  const [band] = useState(createStatusBand);
  const scroll = stage.scrolls[index];
  const [row, setRow] = useState(0);
  useAnimatedReaction(() => Math.floor(Math.max(0, scroll.get()) / (block * 4)) * 4, (next, last) => {
    if (next !== last) scheduleOnRN(setRow, next);
  }, [scroll, block]);
  useLayoutEffect(() => {
    if (!front || !drawn) return;
    band.setSurface(undefined, drawn.lightness);
    band.setView({ row, rows, width: wide, layers: [], offsets: new Map(), report: setStyle });
    return () => band.setView();
  }, [band, front, drawn, row, rows, wide]);
  const config = ROOMS[room], title = shown?.nodes.get(shown.boxes[0].id)?.props.title as Segment[] | string | undefined;
  return (
    <>
      {front ? <StatusBar style={style} /> : null}
      {lit ? <BlockTopBand spoken={config?.title ? shell.text(config.title) : title === undefined ? undefined : seg(title)} width={width} top={chrome.top * block} safeTop={safe.top} block={block}
        back={false} arranging={arranging} diary={config?.kind === 'her'} onArrange={front ? onArrange : undefined} /> : null}
      <View testID="block-bottom-band" accessible={false} onStartShouldSetResponder={() => true}
        style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: chrome.bottom * block, backgroundColor: TOUCHABLE }} />
    </>
  );
});
/** Seen by nobody, but Android lets touches through a view without a colour. */
const TOUCHABLE = 'rgba(255,255,255,0.01)';

/** She as a button, for screen readers and keyboards. A finger is answered on the UI thread and never reaches it. */
function Companion({ room, state, band, wide, spot, onMenu }: {
  room: string; state: BodyState; band: Band; wide: number; spot: Spot | null; onMenu: () => void;
}) {
  const shell = useShell();
  const t = useT();
  const talk = t('shell.talk_to_her', { name: shell.herName });
  const { body } = shell, web = Platform.OS === 'web';
  const act = (name: string) => {
    if (name === 'activate') shell.showDialog();
    if (name === 'pin' || name === 'unpin') body.pin(room, name === 'pin');
    if (name === 'start' || name === 'end' || name === 'up' || name === 'down') body.drag(room, stepBody(state.placement, name));
  };
  if (!spot) return ROOMS[room]?.kind === 'her' ? (
    <View pointerEvents="none" style={{ position: 'absolute', width: 1, height: 1 }}>
      <Pressable role="button" aria-label={talk} onPress={shell.showDialog} style={{ flex: 1 }} />
    </View>
  ) : null;
  const actions: BodyAction[] = state.pinned ? ['unpin'] : ['start', 'end', 'up', 'down', 'pin'];
  const left = Math.max(0, spot.x), width = Math.min(band.width, spot.x + wide) - left;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left, top: spot.y, width, height: wide }}>
      <BodyGestureArea />
      <Pressable testID="companion-body" role="button" aria-label={state.pinned ? t('shell.body_pinned_label', { name: shell.herName }) : talk}
        accessibilityHint={t(web ? 'shell.body_keys' : 'shell.body_hint')}
        accessibilityActions={actions.map((name) => ({ name, label: t(`shell.body_${name}`) }))}
        onAccessibilityAction={(e) => act(e.nativeEvent.actionName)} onPress={shell.showDialog} style={{ flex: 1 }}
        {...(web && {
          'aria-description': t('shell.body_keys'),
          onKeyDown: (e: { nativeEvent: { key: string; shiftKey?: boolean }; preventDefault: () => void }) => {
            const { key, shiftKey } = e.nativeEvent;
            const arrows: Record<string, BodyAction> = { ArrowLeft: band.rtl ? 'end' : 'start', ArrowRight: band.rtl ? 'start' : 'end', ArrowUp: 'up', ArrowDown: 'down' };
            if (key === 'ContextMenu' || (key === 'F10' && shiftKey)) onMenu();
            else if (arrows[key]) act(arrows[key]);
            else return;
            e.preventDefault();
          },
        })} />
    </View>
  );
}

function PinMark() {
  const colors = useTheme().semantic;
  return (
    <View style={{ backgroundColor: colors['surface-raised'], borderRadius: radius.full, padding: space.xs }}>
      <Icon name="pin" color={colors.ink} size={16} />
    </View>
  );
}

function PinMenu({ pinned, onPin, onClose }: { pinned: boolean; onPin: () => void; onClose: () => void }) {
  const t = useT();
  const colors = useTheme().semantic;
  return (
    <Modal transparent visible onRequestClose={onClose} animationType="none">
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <Pressable role="button" aria-label={t('shell.dialog_close')} onPress={onClose} style={{ position: 'absolute', inset: 0 }} />
        <Pressable role="button" onPress={() => { onPin(); onClose(); }} style={{ backgroundColor: colors['surface-raised'], borderRadius: radius.m, padding: space.m, boxShadow: shadow.m }}>
          <Text role="label">{t(`shell.body_${pinned ? 'unpin' : 'pin'}`)}</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

/** A wall of music turns its page while it plays (design_music §4.4). */
function Walls({ room, home }: { room: string; home: Home }) {
  const pages = useWallPages(room);
  const first = useRef(true);
  useEffect(() => {
    link.walls.set(room, pages);
    if (first.current) {
      first.current = false;
      return;
    }
    // A wall in the middle of its music is not what the room looks like the next time.
    const place = home.places.find((p) => p.id === room);
    if (place) place.shelved = false;
    home.again(room);
  }, [room, pages, home]);
  return null;
}

function useTransparencyAllowed(): boolean {
  const [less, setLess] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceTransparencyEnabled?.().then((v) => alive && setLess(v)).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setLess);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return !less;
}
