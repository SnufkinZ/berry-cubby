/**
 * A page of a room above her home, on the world engine (docs/ui/design_world_engine.md §5.5): one
 * place by itself, with the native stack around it. What it was drawn as is kept, so it opens whole
 * the next time; it is shown once the live room has said that this is still what is there.
 */
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PixelRatio, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, useLongPressGesture, usePanGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import { useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import { blockPt } from '../blocks/grid';
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import type { Art, ShaderPack, StylePack } from '../blocks/types';
import { useDirection, useT } from '../i18n';
import type { ChromeInsets, Params } from '../protocol';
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
import { Home } from '../world/home';
import type { Place, Surroundings } from '../world/place';
import { onScreen, PlaceView, screenOf, type PlaceHandle } from '../world/PlaceView';
import { noPours, type Pours } from '../world/pour';
import { usePowerSaving } from '../world/power';
import { worldClock } from '../world/sky';
import { come, down, leave, letGo, rest, SLOP_PT, up, useStage, type Tap } from '../world/stage';
import { ROOMS } from './config';
import { link, sourceFor, wallTapFor } from './homeSource';
import { roomHistory } from './roomHistory';
import { useShell } from './ShellProvider';

/** So many pages are kept as they were drawn. */
const KEPT = 6;
const kept = new Map<string, Map<string, Place>>();
function placesOf(room: string, page: string, params: Params): Map<string, Place> {
  const key = JSON.stringify([room, page, params]);
  const mine = kept.get(key) ?? new Map<string, Place>();
  kept.delete(key);
  kept.set(key, mine);
  for (const old of [...kept.keys()].slice(0, Math.max(0, kept.size - KEPT))) kept.delete(old);
  return mine;
}
type Around = Omit<Surroundings, 'hour'>;
/** What was around the last page of its kind: the size of a sheet is not known before one was open. */
const lastAround = new Map<boolean, Around>();
/** The pages above her home in this session go when the app's data does. */
export const forgetPages = () => kept.clear();

function homeFor(room: string, page: string, params: Params, around: Around, pack: StylePack, shader: ShaderPack): Home {
  const home = new Home([room], around, sourceFor(pack, shader, { page, params }), placesOf(room, page, params));
  home.places[0].casts = home.places[0].shelved = true;
  return home;
}

/** Draws a page the user may open next from the room in front, before anyone asks (§5.1). Resolves when that is done. */
export async function preparePage(room: string, page: string, around: Around, pack: StylePack, shader: ShaderPack, sheet: boolean): Promise<void> {
  const home = homeFor(room, page, {}, lastAround.get(sheet) ?? around, pack, shader);
  // Nobody hears of what goes wrong here: the page is opened as any other then.
  try { await home.ahead(); } finally { home.close(); }
  hide(home.places[0]);
}
/** What is kept of a page may be of another day: it is seen once the live room has said what is there now. */
const hide = (place: Place) => scheduleOnUI(beginDoubt, screenOf(place).doubt, false, -1);

export function PlacePage({ room, page, params, session, instance, top, chrome, sheet, active, walls, onFailed, onLightness, onHer }: {
  room: string; page: string; params: Params; session: RoomSession; instance: string;
  /** Space above the page: a sheet's grabber. */
  top: number;
  chrome: ChromeInsets; sheet: boolean;
  /** The user is on it. */
  active: boolean;
  /** The page a wall of music shows now (design_music §4.4). */
  walls: (hash: string) => Art | undefined;
  /** It cannot be drawn as a picture. */
  onFailed: () => void;
  /** She stands on the page herself, or not. */
  onHer: (there: boolean) => void;
  /** How light the page is, for the status bar over it. */
  onLightness: (read: ReadLightness, width: number) => void;
}) {
  const saving = usePowerSaving();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const hour = useSyncExternalStore(worldClock.subscribe, worldClock.read, worldClock.read);
  const wall = doorColour(room, !!saving, hour);
  return (
    <View testID="place-page" style={{ flex: 1, paddingTop: top, backgroundColor: wall }}>
      <View testID="place-frame" style={{ flex: 1 }} onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (width && height) setSize((old) => (old?.width === width && old.height === height ? old : { width, height }));
      }}>
        {size && saving !== undefined
          ? <Single {...{ room, page, params, session, instance, chrome, sheet, active, walls, onFailed, onLightness, onHer, saving, hour, wall }} width={size.width} height={size.height} /> : null}
      </View>
    </View>
  );
}

function Single({ room, page, params, session, instance, chrome, sheet, active, walls, onFailed, onLightness, onHer, saving, hour, wall, width, height }: Omit<Parameters<typeof PlacePage>[0], 'top'> & {
  saving: boolean; hour: number; wall: string; width: number; height: number;
}) {
  const shell = useShell();
  const t = useT();
  const rtl = useDirection() === 'rtl';
  const reduced = useReducedMotion();
  const { pack, shaderPack } = useContext(PageSettings);
  const shader = shaderPack ?? WARM_CABIN_SHADER;
  const B = blockPt(PixelRatio.get());
  const around = useMemo<Around>(() => ({ rows: Math.ceil(height / B), chromeTop: chrome.top, chromeBottom: chrome.bottom, saving, depth: false, calm: reduced }), [height, B, chrome.top, chrome.bottom, saving, reduced]);
  const [home] = useState(() => homeFor(room, page, params, around, pack, shader));
  const place = home.places[0];
  const handle = useRef<PlaceHandle>(null);
  const [there, setThere] = useState(false);
  const now = useRef({ focus: (_: string) => undefined as void, hold: (_: number, __: number) => undefined as void, letGo: () => undefined as void, talk: () => undefined as void });
  useLayoutEffect(() => {
    now.current = {
      focus: (id) => void handle.current?.focus(id), hold: (x, y) => handle.current?.hold(x, y), letGo: () => handle.current?.letGo(), talk: shell.showDialog,
    };
  });
  const [told] = useState(() => ({
    tap: ({ id, x, y }: Tap) => {
      const on = onScreen(place), control = on?.controls.find((c) => c.id === id);
      if (!on || !control) return;
      if (on.nodes.get(id)?.type === 'input') return void now.current.focus(id);
      home.tap(0, id, on.tapped(id, x + control.origin.x, y + control.origin.y));
    },
    settled: () => undefined,
    lit: () => home.goOn(),
    her: (what: string) => { if (what === 'tap') now.current.talk(); },
    hold: (_: number, x: number, y: number) => now.current.hold(x, y),
    letGo: () => now.current.letGo(),
  }));
  const [veil] = useState(() => { const { doubt, whole } = screenOf(place); return { doubt, whole }; });
  const [veils] = useState(() => [veil]);
  const stage = useStage(1, told, 1, true, 0, veils);
  const pours = useSharedValue<Pours>(noPours());

  useLayoutEffect(() => {
    hide(place);
    return () => hide(place);
  }, [place]);
  useEffect(() => {
    let gone = false;
    const end = home.look(session.report === undefined ? () => undefined : (_room, p) => session.report(p), () => { if (home.failures.size) onFailed(); });
    home.live(room, { session, instance });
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
  }, [home, place, veil, room, session, instance, stage, pours, onFailed]);
  useEffect(() => {
    lastAround.set(sheet, around);
    home.surround(around);
  }, [home, around, sheet]);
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
  const [her, setHer] = useState(false);
  const [spread] = useState(() => () => {
    const on = onScreen(place), { w, B: b } = stage.size.get();
    stage.controls.set([on?.controls ?? []]);
    const inset = on ? (w - on.w * b) / 2 : 0;
    stage.insets.set([inset]);
    const spot: Spot | null = on?.her ? { x: inset + on.her.x * b, y: on.her.y * b } : null;
    setHer(!!spot);
    scheduleOnUI(come, stage, [spot]);
  });
  useEffect(() => place.subscribe(spread), [place, spread]);

  useEffect(() => onHer(her), [her, onHer]);

  const { own } = stage;
  const pan = usePanGesture({
    // It never takes the touch: a page by itself goes nowhere, and the way back belongs to the system.
    activeOffsetX: [-1e5, 1e5], failOffsetY: [-SLOP_PT, SLOP_PT], maxPointers: 1,
    onTouchesDown: (e) => {
      'worklet';
      const touch = e.changedTouches[0];
      if (touch) down(stage, touch.id, touch.x, touch.y);
    },
    onTouchesMove: (e) => {
      'worklet';
      const f = own.get().finger, touch = e.changedTouches.find((c) => c.id === f?.id);
      if (f && touch && Math.hypot(touch.x - f.x, touch.y - f.y) > SLOP_PT) letGo(stage);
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
  const context = useMemo<RoomContextValue>(() => ({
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
          {her ? <View pointerEvents="none" style={StyleSheet.absoluteFill}><HerView stage={stage} B={B} hour={hour} saving={saving} pack={pack} shader={shader} hidden={shell.dialogOpen} pins={NONE} pin={null} /></View> : null}
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}
const NONE: readonly boolean[] = [];
