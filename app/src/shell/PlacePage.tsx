/**
 * A page of a room above her home, on the world engine (docs/ui/design_world_engine.md §5.5): one
 * place by itself, with the page stack around it. It is drawn before it is opened (pagesAhead.ts), so it
 * comes in with what is on it, and the live room follows; one that may be outdated is shown once the
 * live room has said what is there. She follows the user onto it once it has come in.
 */
import { useNavigation } from 'expo-router';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PixelRatio, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, GestureStateManager, useLongPressGesture, usePanGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import { useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import { blockPt } from '../blocks/grid';
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import type { Art } from '../blocks/types';
import { useDirection, useT } from '../i18n';
import type { ChromeInsets, Params, Problem } from '../protocol';
import { PageSettings } from '../render/blocks/pageSettings';
import type { ReadLightness } from '../render/blocks/statusBand';
import type { RoomContextValue } from '../render/context';
import type { RoomSession } from '../render/session';
import { useSegments } from '../render/segments';
import { useArrival } from '../render/speed';
import { beginDoubt, endDoubt, hiddenBy } from '../world/doubt';
import { doorColour } from '../world/door';
import type { Spot } from '../world/figure';
import { HerView } from '../world/HerView';
import type { Place } from '../world/place';
import { onScreen, PlaceView, screenOf, type PlaceHandle } from '../world/PlaceView';
import { noPours, type Pours } from '../world/pour';
import { usePowerSaving } from '../world/power';
import { worldClock } from '../world/sky';
import { carry, come, down, HER_WIDE, hopIn, keepPress, leave, letGo, rest, SLOP_PT, up, useStage, type Tap } from '../world/stage';
import { atPointer, type Band } from './body';
import { finishBuilds } from './builds';
import { useBottomInset } from './chrome';
import { ROOMS } from './config';
import { Companion, PinMark, PinMenu, spotOf } from './herHere';
import { link, wallTapFor } from './homeSource';
import { beOn, canSlideIn, homeFor, type Around } from './pagesAhead';
import { roomHistory } from './roomHistory';
import { useShell } from './ShellProvider';
import { pageComing, told, useTold } from './told';

/** What is kept of a page may be of another day: it is seen once the live room has said what is there now. */
const hide = (place: Place) => scheduleOnUI(beginDoubt, screenOf(place).doubt, false, -1);
/** She comes after the page, so there are never two of her; where the end of its way in cannot be heard, after this long. */
const IN_AFTER_MS = 520;

export function PlacePage({ room, page, params, session, instance, top, first, chrome, sheet, active, walls, onFailed, onLightness, onTall }: {
  room: string; page: string; params: Params; /** The live room, once it is there. */
  session: RoomSession | null; instance: string | null;
  /** Space above the page: a sheet's grabber. */
  top: number;
  /** Its size, as far as that is known before it is laid out. */
  first: { width: number; height: number };
  chrome: ChromeInsets; sheet: boolean;
  /** The user is on it. */
  active: boolean;
  /** The page a wall of music shows now (design_music §4.4). */
  walls: (hash: string) => Art | undefined;
  /** It cannot be drawn as a picture. */
  onFailed: () => void;
  /** How high all of it is, in points. */
  onTall?: (height: number) => void;
  /** How light the page is, for the status bar over it. */
  onLightness: (read: ReadLightness, width: number) => void;
}) {
  const saving = usePowerSaving();
  const [size, setSize] = useState(first);
  const hour = useSyncExternalStore(worldClock.subscribe, worldClock.read, worldClock.read);
  // A page has a colour of its own, which need not be the room's: its own is used as soon as it is known.
  const [own, setOwn] = useState<string | null>(null);
  const wall = own ?? doorColour(room, !!saving, hour);
  return (
    <View testID="place-page" style={{ flex: 1, paddingTop: top, backgroundColor: wall }}>
      <View testID="place-frame" style={{ flex: 1 }} onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (width && height) setSize((old) => (old?.width === width && old.height === height ? old : { width, height }));
      }}>
        {saving !== undefined
          ? <Single {...{ room, page, params, session, instance, chrome, sheet, active, walls, onFailed, onLightness, onTall, saving, hour, wall, onWall: setOwn }} width={size.width} height={size.height} /> : null}
      </View>
    </View>
  );
}

function Single({ room, page, params, session, instance, chrome, sheet, active, walls, onFailed, onLightness, onTall, saving, hour, wall, onWall, width, height }: Omit<Parameters<typeof PlacePage>[0], 'top' | 'first'> & {
  saving: boolean; hour: number; wall: string; onWall: (colour: string | null) => void; width: number; height: number;
}) {
  const shell = useShell();
  const t = useT();
  const rtl = useDirection() === 'rtl';
  const reduced = useReducedMotion();
  const { pack, shaderPack } = useContext(PageSettings);
  const shader = shaderPack ?? WARM_CABIN_SHADER;
  const B = blockPt(PixelRatio.get());
  const around = useMemo<Around>(() => ({ rows: sheet ? 0 : Math.ceil(height / B), chromeTop: chrome.top, chromeBottom: chrome.bottom, saving, depth: false, calm: reduced }), [sheet, height, B, chrome.top, chrome.bottom, saving, reduced]);
  // Seen from the first moment on when it is known to be right.
  const [{ home, known }] = useState(() => {
    const at = { room, page, params, sheet }, known = canSlideIn(at, around);
    return { known, home: homeFor(at, around, pack, shader) };
  });
  const place = home.places[0];
  const mine = useSyncExternalStore(place.subscribe, () => place.wall, () => place.wall);
  useLayoutEffect(() => onWall(mine), [mine, onWall]);
  const handle = useRef<PlaceHandle>(null);
  const [there, setThere] = useState(false);
  const now = useRef({
    focus: (_: string) => undefined as void, hold: (_: number, __: number) => undefined as void, letGo: () => undefined as void,
    her: (_: 'tap' | 'hold' | 'lift' | 'drop', __: number, ___: number) => undefined as void, failed: () => undefined as void, report: (_: Problem) => undefined as void,
  });
  const [calls] = useState(() => ({
    tap: ({ id, x, y }: Tap) => {
      const on = onScreen(place), control = on?.controls.find((c) => c.id === id);
      if (!on || !control) return;
      if (on.nodes.get(id)?.type === 'input') return void now.current.focus(id);
      home.tap(0, id, on.tapped(id, x + control.origin.x, y + control.origin.y));
    },
    settled: () => undefined,
    lit: () => home.goOn(),
    her: (what: 'tap' | 'hold' | 'lift' | 'drop', _place: number, x: number, y: number) => now.current.her(what, x, y),
    hold: (_: number, x: number, y: number) => now.current.hold(x, y),
    letGo: () => now.current.letGo(),
  }));
  const [veil] = useState(() => { const { doubt, whole } = screenOf(place); return { doubt, whole }; });
  const [veils] = useState(() => [veil]);
  const stage = useStage(1, calls, 1, true, 0, veils);
  const pours = useSharedValue<Pours>(noPours());

  useLayoutEffect(() => {
    if (!known) hide(place);
    // What the user does there is not what the next one begins with.
    beOn({ room, page, params, sheet });
    return () => hide(place);
  }, [place, known, room, page, params, sheet]);
  useEffect(() => {
    let gone = false;
    const end = home.look((_room, p) => now.current.report(p), () => { if (home.failures.size) now.current.failed(); });
    void home.start(0).then(() => place.untilSeen()).then(() => {
      // One that cannot be drawn as it is now stays hidden: the live page takes over.
      if (gone || home.failures.size) return;
      scheduleOnUI(endDoubt, veil.doubt, 0);
      setThere(true);
    });
    const changed = roomHistory.onChange((id) => { if (id === room) home.again(id); });
    return () => {
      gone = true;
      changed();
      end();
      home.close();
      scheduleOnUI(leave, stage);
      scheduleOnUI(() => {
        'worklet';
        pours.get().jobs = [];
      });
    };
  }, [home, place, veil, room, stage, pours]);
  useEffect(() => { if (session && instance) home.live(room, { session, instance }); }, [home, room, session, instance]);
  useEffect(() => home.surround(around), [home, around]);
  // The page is not mounted anew for another language or text size, so it is told.
  const wording = useSegments(), { fontScale } = useWindowDimensions();
  useEffect(() => home.refresh(), [home, wording, fontScale, width]);
  useLayoutEffect(() => {
    stage.size.set({ w: width, h: height, B, count: 1, rtl });
    stage.feel.set({ response: 0.42, reduced, depth: 0 });
  }, [stage, width, height, B, rtl, reduced]);
  const first = useRef(true);
  useEffect(() => {
    link.walls.set(room, walls);
    if (first.current) {
      first.current = false;
      return;
    }
    home.places.forEach((p) => { p.shelved = false; });
    home.again(room);
  }, [room, walls, home]);
  useEffect(() => place.attend(active && there), [place, active, there]);

  const drawn = useSyncExternalStore(place.subscribe, () => place.drawn, () => place.drawn);
  useEffect(() => { if (drawn && place.shown) onLightness(drawn.lightness, place.shown.w); }, [drawn, place, onLightness]);
  const tall = drawn && place.shown ? place.shown.h * place.shown.B : null;
  useLayoutEffect(() => { if (tall !== null) onTall?.(tall); }, [tall, onTall]);

  // ── her ───────────────────────────────────────────────────────────────────
  const { body } = shell;
  const state = useSyncExternalStore(body.subscribe, () => body.state(room), () => body.state(room));
  const bottom = height - useBottomInset(false), above = chrome.top * B;
  const band = useMemo<Band>(() => ({ width, top: above, bottom, rtl }), [width, above, bottom, rtl]);
  /** She may be put anywhere here. In her own rooms she stands where she drew herself, and on a sheet she is only when she is drawn there. */
  const free = !sheet && ROOMS[room]?.kind !== 'her';
  const arrived = useArrived();
  const [standing] = useState(() => told<Spot | null>(null));
  const spot = useTold(standing);
  const [menu, setMenu] = useState(false);
  const ownSpot = useCallback((): Spot | null => {
    const on = onScreen(place), { w, B: b } = stage.size.get();
    return on?.her ? { x: (w - on.w * b) / 2 + on.her.x * b, y: on.her.y * b } : null;
  }, [place, stage]);
  const spread = useCallback(() => {
    const on = onScreen(place), { w, B: b } = stage.size.get(), mine = ownSpot();
    stage.controls.set([on?.controls ?? []]);
    stage.insets.set([on ? (w - on.w * b) / 2 : 0]);
    stage.glows.set([place.glow]);
    const stands = free && (state.movedBy !== 'default' || state.pinned || !mine) ? spotOf(state.placement, band, HER_WIDE * b) : mine;
    stage.hers.set({ there: arrived && active && !shell.dialogOpen && !shell.keyboardUp, loose: [free && !state.pinned] });
    standing.set(stands);
    scheduleOnUI(come, stage, [stands]);
  }, [place, stage, standing, ownSpot, free, state, band, arrived, active, shell.dialogOpen, shell.keyboardUp]);
  useEffect(() => {
    spread();
    return place.subscribe(spread);
  }, [place, spread]);
  useLayoutEffect(() => {
    now.current = {
      focus: (id) => void handle.current?.focus(id), hold: (x, y) => handle.current?.hold(x, y), letGo: () => handle.current?.letGo(),
      failed: onFailed, report: (p) => (session ? session.report(p) : shell.report(room, p)),
      her: (what, x, y) => {
        if (what === 'tap') shell.showDialog();
        if (!free) return;
        if (what === 'hold') setMenu(true);
        if (what === 'lift') finishBuilds();
        if (what === 'drop') body.drag(room, atPointer({ x, y }, band, true));
      },
    };
  });
  const hidden = !arrived || !active || shell.dialogOpen || shell.keyboardUp;
  // One hop, and she is there.
  useEffect(() => { if (arrived) scheduleOnUI(hopIn, stage); }, [arrived, stage]);
  const waiting = useTold(pageComing);
  useEffect(() => { if (active) scheduleOnUI(keepPress, stage, waiting); }, [active, waiting, stage]);

  const { own } = stage;
  const pan = usePanGesture({
    // It never takes the touch: a page by itself goes nowhere, and the way back belongs to the system.
    activeOffsetX: [-1e5, 1e5], failOffsetY: [-SLOP_PT, SLOP_PT], maxPointers: 1,
    onTouchesDown: (e) => {
      'worklet';
      const touch = e.changedTouches[0];
      if (touch && down(stage, touch.id, touch.x, touch.y)) GestureStateManager.activate(e.handlerTag);
    },
    onTouchesMove: (e) => {
      'worklet';
      const f = own.get().finger, touch = e.changedTouches.find((c) => c.id === f?.id);
      if (f && touch && f.mode === 'her') carry(stage, touch.x, touch.y);
      else if (f && touch && Math.hypot(touch.x - f.x, touch.y - f.y) > SLOP_PT) letGo(stage);
    },
    onTouchesUp: (e) => {
      'worklet';
      const f = own.get().finger, touch = e.changedTouches.find((c) => c.id === f?.id);
      if (touch) up(stage, touch.x, touch.y, false);
    },
    onFinalize: () => {
      'worklet';
      const f = own.get().finger;
      if (f) up(stage, f.x, f.y, true);
    },
  });
  const long = useLongPressGesture({
    minDuration: 500, maxDistance: SLOP_PT,
    onActivate: () => {
      'worklet';
      rest(stage);
    },
  });
  const gesture = useSimultaneousGestures(pan, long);
  const context = useMemo<RoomContextValue | null>(() => session && ({
    store: session.store, kind: ROOMS[room]?.kind ?? 'app', report: session.report, dev: __DEV__, channel: session.channel,
    wallTap: wallTapFor(room, (title) => t('shell.music_wall', { title })),
  }), [session, room, t]);
  useArrival(there);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <GestureDetector gesture={gesture}>
        <View collapsable={false} style={{ flex: 1, overflow: 'hidden' }}>
          <PlaceView place={place} index={0} stage={stage} pours={pours} pack={pack} wall={wall} width={width} height={height} front={active}
            room={context} instance={instance} handle={handle} onShown={spread}
            onActivate={(id) => (hiddenBy(veil) ? undefined : onScreen(place)?.nodes.get(id)?.type === 'input' ? void handle.current?.focus(id) : home.tap(0, id, { x: 0, y: 0 }))} />
          {spot ? <View pointerEvents="none" style={StyleSheet.absoluteFill}><HerView stage={stage} B={B} hour={hour} saving={saving} pack={pack} shader={shader} hidden={hidden} pins={state.pinned && free ? PINNED : NONE} pin={<PinMark />} /></View> : null}
          {free && spot && !hidden ? <Companion room={room} state={state} band={band} wide={HER_WIDE * B} spot={spot} onMenu={() => setMenu(true)} /> : null}
        </View>
      </GestureDetector>
      {menu ? <PinMenu pinned={state.pinned} onClose={() => setMenu(false)} onPin={() => body.pin(room, !state.pinned)} /> : null}
    </GestureHandlerRootView>
  );
}
const NONE: readonly boolean[] = [], PINNED: readonly boolean[] = [true];

/** The page has come all the way in. */
function useArrived(): boolean {
  const navigation = useNavigation();
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const there = () => setArrived(true), timer = setTimeout(there, IN_AFTER_MS);
    // Only the native stack tells.
    const stop = navigation.addListener('transitionEnd' as never, there as never);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [navigation]);
  return arrived;
}
