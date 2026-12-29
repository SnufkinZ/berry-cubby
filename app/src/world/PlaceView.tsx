/**
 * One place on the screen (docs/ui/design_world_engine.md §4.2, §5.3): its still
 * picture in a TextureView, its text and its controls for screen readers, all
 * inside one native view that the camera moves. A press only lays the picture
 * made ahead over the still one.
 */
import { BlendMode, Canvas, ClipOp, FilterMode, MipmapMode, Picture, Skia, TileMode, createPicture, type SkImage } from '@shopify/react-native-skia';
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { Image as Photo, PixelRatio, Pressable, StyleSheet, Text, View, type TextStyle } from 'react-native';
import Animated, { makeMutable, useAnimatedReaction, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useDerivedValue, useFrameCallback, useReducedMotion, useSharedValue, withDelay, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { outlineOffsets } from '../blocks/centreLight';
import { plateLook, type RevealLook } from '../blocks/hit';
import { tickAt } from '../blocks/playback';
import { TIMING } from '../blocks/transitions';
import type { StylePack } from '../blocks/types';
import { motion } from '../design/tokens';
import { RoomContext, type RoomContextValue } from '../render/context';
import { useSegments } from '../render/segments';
import { FrameClip } from '../render/blocks/FrameClip';
import { offsetAt } from '../render/blocks/motion';
import { Entry, WallLight } from '../render/blocks/PageControls';
import { animatedLighting } from '../render/blocks/shaderPicture';
import { useIncreasedContrast } from '../render/blocks/useIncreasedContrast';
import { makeImage } from '../render/blocks/CanvasTiles';
import { formatProp } from '../render/blocks/pageText';
import { hiddenBy, SURE, trust, type Doubt } from './doubt';
import { PLAIN, emptyPlace, fillPlace, nothingFilled, showStill, type Apart, type Filled, type Looks, type Still, type Wanted } from './fill';
import { overWith, playMoves, type Moves } from './moves';
import { readCells, type Live, type Rect } from './painter';
import type { Field, Place, Shown, Words } from './place';
import type { Pours } from './pour';
import { aside, moving, pressShown, type Stage } from './stage';
import { readable, revealed } from './words';

/** A revealed text stays so long after the finger is up. */
const REVEAL_MS = 2000;
/** So long after the last movement a page counts as not scrolled any more. */
const SCROLL_OVER_MS = 250;
const DENSITY = PixelRatio.get();

/** Leaves a hole where it is drawn. */
const HOLE = Skia.Paint();
HOLE.setBlendMode(BlendMode.DstOut);

/** The most the layers may ever stand aside, as a part of the way: so much more of a view there has to be. */
export const MOST_DEPTH = 0.14;

const keys = new WeakMap<object, number>();
let nextKey = 1;
const keyOf = (o: object) => {
  let key = keys.get(o);
  if (key === undefined) keys.set(o, (key = nextKey++));
  return key;
};
const made = new WeakMap<object, SkImage | null>();
/** An image of cells, a pixel a cell, made once for each `owner`. */
const cellImage = (owner: object, cells: { w: number; h: number; bytes: Uint8Array }) => {
  if (!made.has(owner)) made.set(owner, makeImage(cells));
  return made.get(owner) ?? null;
};

/** What of a place is on the graphics side. It outlives the page: a place that was shown once is there at once the next time. */
interface Screen {
  /** The last whose picture is there. Its text comes with its picture; until then the old ones stay, both. */
  there: Shown | null;
  still: SharedValue<Still | null>; looks: SharedValue<Looks>; apart: SharedValue<Apart | null>; filled: SharedValue<Filled>;
  /** When the canvases of the layers were laid out; 0 while they are not. */
  ready: SharedValue<number>;
  /** 1 once the picture and the text can appear together. */
  whole: SharedValue<number>;
  /** Whether what it shows may be outdated: nobody comes upon it then. */
  doubt: SharedValue<Doubt>;
}
const screens = new WeakMap<Place, Screen>();
export function screenOf(place: Place): Screen {
  let screen = screens.get(place);
  if (!screen) {
    const made: Screen = (screen = {
      there: null, still: makeMutable<Still | null>(null), looks: makeMutable<Looks>({}), apart: makeMutable<Apart | null>(null),
      filled: makeMutable<Filled>(nothingFilled()), ready: makeMutable(0), whole: makeMutable(0), doubt: makeMutable<Doubt>(SURE),
    });
    screens.set(place, made);
    place.onGone = () => {
      made.there = null;
      scheduleOnUI(emptyPlace, made.filled, made.still, made.looks, made.apart, made.whole);
    };
  }
  return screen;
}

/** What of a place the user sees now: the newest, as soon as its picture is there. Only that can be touched. */
export function onScreen(place: Place): Shown | null {
  const { shown } = place, { there } = screenOf(place);
  return shown && shown.picture === there?.picture ? shown : there;
}

/** What is to be on the graphics side for the place as it is now. Its strips are on their way from here on. */
function wantedOf(place: Place, target: Shown, soon?: boolean): Wanted {
  const { B, w, h, picture, cast } = target, { depth } = place;
  const wanted: Wanted = {
    version: place.version, soon,
    key: keyOf(picture), whole: target.whole, picture, w, h, B, cast,
    looks: target.controls.flatMap(({ id }) => {
      const look = place.looks.get(id), shade = look ? look.shade : target.shades.get(id);
      if (!look && !shade) return [];
      const dark = { shadeAt: shade?.at ?? null, shade: shade ? cellImage(shade, { w: shade.at.w, h: shade.at.h, bytes: shade.bytes }) : null };
      return [look ? { id, stamp: look.stamp, area: look.area, offset: look.offset, cast: look.cast, ...dark }
        : { id, stamp: 'shade ' + JSON.stringify(shade!.at), area: shade!.at, offset: { x: 0, y: 0 }, cast: null, ...dark }];
    }),
    depth: depth && { stamp: depth.stamp, near: depth.near?.casts ?? null, far: depth.far?.casts ?? null },
  };
  place.sent();
  return wanted;
}

/** Nobody waits longer than this for a picture that nobody sees yet. */
const FILL_MOST_MS = 2000;
/** Whether the first drawing of a view of this place would already show it as it is now. */
export const isFilled = (place: Place) => !!place.shown && screenOf(place).there?.picture === place.shown.picture;
/**
 * Puts the picture of a place on the graphics side before there is a view of it, with the frames of a
 * page that is there. `index`: beyond the places of that page. Resolves when it is there; a view that
 * comes first goes on with it. `soon`: the user waits for it.
 */
export function fillAhead(place: Place, stage: Stage, pours: SharedValue<Pours>, index: number, soon: boolean): Promise<void> {
  const target = place.shown, { filled, still, looks, apart, ready, whole, doubt } = screenOf(place);
  if (!target || place.watched) return Promise.resolve();
  if (isFilled(place)) {
    // It is what is there after all.
    scheduleOnUI(trust, doubt);
    return Promise.resolve();
  }
  return new Promise((done) => {
    const arrived = (key: number) => {
      if (!place.watched && place.shown?.picture === target.picture) {
        screenOf(place).there = target;
        scheduleOnUI(() => {
          'worklet';
          if (!showStill(filled, still, looks, apart, key)) return;
          whole.set(1);
          trust(doubt);
        });
      }
      done();
    };
    // The page whose frames it takes may be left meanwhile.
    setTimeout(done, FILL_MOST_MS);
    scheduleOnUI(fillPlace, stage, pours, index, filled, still, looks, apart, ready, wantedOf(place, target, soon), arrived, () => undefined);
  });
}

/** What a page asks of a place from outside. */
export interface PlaceHandle { focus: (id: string) => boolean; hold: (x: number, y: number) => void; letGo: () => void; top: () => void }

export function PlaceView({ place, index, stage, pours, pack, wall, width, height, front, room, instance, over, handle, onActivate, onShown }: {
  place: Place; index: number; stage: Stage; pours: SharedValue<Pours>; pack: StylePack;
  /** The colour of its wall as long as the place does not know it itself. */
  wall: string; width: number; height: number;
  /** The user is here. */
  front: boolean;
  /** The live room, once there is one, and the page of it. */
  room: RoomContextValue | null; instance: string | null;
  /** A live page that covers the picture. */
  over?: ReactNode;
  handle: Ref<PlaceHandle>;
  onActivate: (id: string) => void;
  /** Something else is on the screen now. */
  onShown: () => void;
}) {
  const target = useSyncExternalStore(place.subscribe, () => place.shown, () => place.shown);
  const version = useSyncExternalStore(place.subscribe, () => place.version, () => place.version);
  const colour = useSyncExternalStore(place.subscribe, () => place.wall, () => place.wall) ?? wall;
  const [screen] = useState(() => screenOf(place));
  const [there, setThere] = useState(screen.there);
  const shown = target && target.picture === there?.picture ? target : there;
  const wantedNow = useRef(target);
  const { still, looks, apart, filled, ready, whole, doubt } = screen;
  // Only what a drawing reads: whatever it captures draws it again.
  const { at, own, size, scrolls, press, carried, feel, duck, spots } = stage;
  const scroll = scrolls[index];
  const reduced = useReducedMotion();
  const playing = useSharedValue<{ moves: Moves; from: number } | null>(null), age = useSharedValue(0);

  useEffect(() => place.watch(), [place]);
  const [finished] = useState(() => (at: number) => place.filledUp(at));
  const [arrived] = useState(() => (key: number) => {
    const latest = wantedNow.current;
    if (!latest || keyOf(latest.picture) !== key) return;
    screen.there = latest;
    setThere(latest);
  });
  useEffect(() => () => scheduleOnUI(() => {
    'worklet';
    // The canvases of the layers go with the page. Until the next ones are there the place is in one piece.
    const f = filled.get(), on = apart.get();
    if (on && f.apart === on) {
      const made: Record<string, SkImage> = {};
      if (on.near) Object.assign(made, { bare: on.near.bare, things: on.near.things });
      if (on.far) {
        made.panes = on.far.panes;
        on.far.views.forEach((v, i) => { made['view ' + i] = v.image; });
      }
      f.parts = { stamp: on.stamp, made };
      f.apart = null;
      apart.set(null);
    }
    ready.set(0);
  }), [filled, apart, ready]);
  useEffect(() => {
    wantedNow.current = target;
    if (!target) return;
    scheduleOnUI(fillPlace, stage, pours, index, filled, still, looks, apart, ready, { ...wantedOf(place, target), version }, arrived, finished);
  }, [target, version, place, stage, pours, index, filled, still, looks, apart, ready, arrived, finished]);

  useLayoutEffect(onShown, [shown, onShown]);
  // The text is in the native tree by now; the picture follows in the same turn of the UI thread.
  const key = there ? keyOf(there.picture) : 0;
  useLayoutEffect(() => {
    if (!key) return;
    scheduleOnUI(() => {
      'worklet';
      if (!showStill(filled, still, looks, apart, key)) return;
      // One that is looked at already comes up softly instead of all at once.
      const soft = !whole.get() && !own.get().shut && !feel.get().reduced && Math.abs(at.get() - index) < 1;
      if (soft) whole.set(withTiming(1, { duration: motion.quick }));
      else if (!whole.get()) whole.set(1);
      const { there: since } = own.get();
      while (since.length <= index) since.push(0);
      if (!since[index]) since[index] = performance.now();
    });
  }, [key, index, own, filled, still, looks, apart, whole, at, feel]);
  // Told after both are on their way, so whoever waited for this finds them there.
  useLayoutEffect(() => { if (shown) place.seen(shown); }, [place, shown]);
  // A screen reader or a keyboard finds nothing in a place that is hidden either.
  const [hidden, setHidden] = useState(false);
  useAnimatedReaction(() => hiddenBy({ doubt, whole }), (now, was) => {
    if (now !== was) scheduleOnRN(setHidden, now);
  }, [doubt, whole]);

  // What happens as this picture comes, over it, once.
  const moves = shown?.moves ?? null;
  const played = useRef<Moves | null>(null);
  useLayoutEffect(() => {
    if (!moves || played.current === moves) return;
    played.current = moves;
    scheduleOnUI(play, playing, age, moves);
  }, [moves, playing, age]);

  const picture = useDerivedValue(() => {
    const s = still.get(), go = playing.get(), since = go ? age.get() : 0, p = press.get(), all = looks.get(), layers = apart.get();
    const look = p && p.place === index ? all[p.id] : undefined, sunk = !!p?.sunk && !!look?.image;
    const drawn = createPicture((canvas) => {
      if (!s) return;
      const { B } = s;
      const lay = (image: SkImage, on: Rect, paint = PLAIN) => {
        const from = Skia.XYWHRect(0, 0, image.width(), image.height());
        canvas.drawImageRectOptions(image, from, Skia.XYWHRect(on.x * B, on.y * B, on.w * B, on.h * B), FilterMode.Nearest, MipmapMode.None, paint);
      };
      if (s.image) lay(s.image, { x: 0, y: 0, w: s.w, h: s.h });
      // Without memory for the image it is drawn directly (§7.2).
      else canvas.drawPicture(s.picture);
      if (layers?.near) lay(layers.near.bare, layers.near.at);
      if (layers?.far) {
        lay(layers.far.holes, layers.far.at, HOLE);
        lay(layers.far.panes, layers.far.at);
      }
      if (go) playMoves(canvas, go.moves, since, B, DENSITY, PLAIN);
      if (!look) return;
      if (sunk) lay(look.image!, look.area);
      if (look.shade && look.shadeAt)
        lay(look.shade, { ...look.shadeAt, x: look.shadeAt.x + (sunk ? look.offset.x : 0), y: look.shadeAt.y + (sunk ? look.offset.y : 0) });
    });
    if (p && look) pressShown(own, p);
    return drawn;
  });
  const settles = () => {
    'worklet';
    duck.set(reduced ? 0 : withDelay(SCROLL_OVER_MS, withTiming(0, { duration: motion.gentle })));
  };
  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scroll.set(e.contentOffset.y);
    },
    onBeginDrag: () => {
      if (spots.get()[index]?.fixed) duck.set(reduced ? 1 : withTiming(1, { duration: motion.gentle }));
    },
    onEndDrag: settles,
    onMomentumEnd: settles,
  }, [reduced, index]);
  const moved = useAnimatedStyle(() => {
    const { w, rtl } = size.get(), d = index - at.get();
    return { transform: [{ translateX: (rtl ? -d : d) * w }], opacity: Math.abs(d) < 1 ? 1 : 0 };
  });
  const seen = useAnimatedStyle(() => ({ opacity: hiddenBy({ doubt, whole }) ? 0 : whole.get() }));
  const nearer = useAnimatedStyle(() => ({ transform: [{ translateX: aside({ at, size, feel }, index) }] }));
  const farther = useAnimatedStyle(() => ({ transform: [{ translateX: -aside({ at, size, feel }, index) }] }));
  // The canvases of the layers stand where the newest layers are; what is drawn on them knows its own place.
  const { near, far } = place.layersAt ?? {};
  const spare = target ? Math.ceil((MOST_DEPTH * width) / target.B) + 2 : 0;
  const farAt = useMemo(() => far && { ...far, x: far.x - spare, w: far.w + 2 * spare }, [far, spare]);
  const list = useAnimatedRef<Animated.ScrollView>();
  const fields = useRef(new Map<string, { focus(): void }>());
  const [open, setOpen] = useState<ReadonlyMap<string, RevealLook> | null>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closing.current), []);
  useImperativeHandle(handle, () => ({
    focus: (id) => {
      const field = fields.current.get(id);
      field?.focus();
      return !!field;
    },
    hold: (x, y) => {
      const on = onScreen(place);
      if (!on) return;
      const nodes = revealed(on.words, on.hits(), x, y);
      if (!nodes.length) return;
      clearTimeout(closing.current);
      const cells = readCells(on.picture, on.w, on.h, on.B);
      setOpen(new Map(on.words.filter((t) => nodes.includes(t.node)).map((t) => [t.node, readable(pack, t, cells, on.w, on.h)])));
    },
    letGo: () => {
      clearTimeout(closing.current);
      closing.current = setTimeout(() => setOpen(null), reduced ? 0 : REVEAL_MS);
    },
    top: () => list.current?.scrollTo({ y: 0, animated: true }),
  }), [place, pack, list, reduced]);
  const contrast = useIncreasedContrast();
  const plain = useMemo(() => {
    if (!contrast || !shown) return null;
    const cells = readCells(shown.picture, shown.w, shown.h, shown.B);
    return new Map(shown.words.map((t) => [t.node, readable(pack, t, cells, shown.w, shown.h)]));
  }, [contrast, shown, pack]);
  const live = place.live, watched = front && !!shown && shown.picture === target?.picture;
  const laid = () => scheduleOnUI(() => {
    'worklet';
    ready.set(performance.now());
  });
  return (
    <Animated.View testID={`place-${place.id}`} aria-hidden={!front} importantForAccessibility={front ? 'auto' : 'no-hide-descendants'} style={[{ position: 'absolute', top: 0, left: 0, width, height, backgroundColor: colour, overflow: 'hidden' }, moved]}>
      <Animated.ScrollView ref={list} testID="place-scroll" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentInsetAdjustmentBehavior="never" nestedScrollEnabled onScroll={onScroll} scrollEventThrottle={1} showsVerticalScrollIndicator={false} overScrollMode="never" style={{ flex: 1 }}>
        {shown ? (
          <Animated.View testID={hidden ? 'place-hidden' : 'place-shown'} aria-hidden={hidden} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'} pointerEvents={hidden ? 'none' : 'auto'}
            style={[{ width: shown.w * shown.B, height: shown.h * shown.B, alignSelf: 'center' }, seen]}>
            {farAt ? <Layer kind="far" at={farAt} B={shown.B} apart={apart} style={farther} onLaid={laid} /> : null}
            <Canvas android={{ surfaceType: 'TextureView' }} pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Picture picture={picture} />
            </Canvas>
            {live && watched ? <LiveLayer live={live} B={shown.B} index={index} stage={stage} looks={looks} apart={apart} /> : null}
            {near ? <Layer kind="near" at={near} B={shown.B} apart={apart} style={nearer} onLaid={laid} /> : null}
            {shown.words.map((t) => (
              <Line key={t.node} t={t} B={shown.B} index={index} carried={carried} looks={looks} playing={playing} age={age} still={at}
                read={open?.get(t.node) ?? plain?.get(t.node) ?? (contrast ? plateLook(pack) : null)} />
            ))}
            {hidden ? null : <Reachable shown={shown} room={room} instance={instance} onActivate={onActivate} />}
            {shown.fields.map((f) => <Writing key={f.id} field={f} B={shown.B} shown={shown} room={room} instance={instance} fields={fields} onFocus={(on) => place.focus(on ? f.id : undefined)} />)}
          </Animated.View>
        ) : null}
      </Animated.ScrollView>
      {over}
    </Animated.View>
  );
}

/** Plays what changed, from now on. */
function play(playing: SharedValue<{ moves: Moves; from: number } | null>, age: SharedValue<number>, moves: Moves) {
  'worklet';
  const old = playing.get(), mine = { moves, from: performance.now() };
  age.set(0);
  playing.set(mine);
  if (old) overWith(old.moves);
  const go = () => {
    if (playing.get()?.from !== mine.from) return;
    const since = performance.now() - mine.from;
    if (since < moves.span) {
      age.set(since);
      requestAnimationFrame(go);
      return;
    }
    playing.set(null);
    overWith(moves);
  };
  requestAnimationFrame(go);
}

/** What moves by itself, over the still picture and within its own bounds. It stands while the camera moves. */
function LiveLayer({ live, B, index, stage, looks, apart }: { live: Live; B: number; index: number; stage: Stage; looks: SharedValue<Looks>; apart: SharedValue<Apart | null> }) {
  const { at, ticks, loop, pictures, water } = live, { press, at: camera } = stage;
  const tick = useSharedValue(0), time = useSharedValue(0);
  useFrameCallback(({ timestamp }) => {
    if (moving(stage)) return;
    const next = tickAt(ticks, loop, timestamp);
    if (next !== tick.get()) tick.set(next);
    if (water) time.set((timestamp / 1000) % 4096);
  });
  const picture = useDerivedValue(() => {
    const i = Math.min(tick.get(), pictures.length - 1), wet = water?.[i], clock = wet ? time.get() : 0;
    const p = press.get(), look = p?.sunk && p.place === index ? looks.get()[p.id] : undefined;
    return createPicture((canvas) => {
      canvas.translate(-at.x * B, -at.y * B);
      canvas.clipRect(Skia.XYWHRect(at.x * B, at.y * B, at.w * B, at.h * B), ClipOp.Intersect, false);
      if (wet) {
        canvas.drawPicture(animatedLighting(wet.frame, clock, null));
        if (wet.over) canvas.drawPicture(wet.over);
      } else canvas.drawPicture(pictures[i]);
      // A control that is pressed in its midst is not covered by it.
      if (look?.image) canvas.drawImageRectOptions(look.image, Skia.XYWHRect(0, 0, look.image.width(), look.image.height()),
        Skia.XYWHRect(look.area.x * B, look.area.y * B, look.area.w * B, look.area.h * B), FilterMode.Nearest, MipmapMode.None, PLAIN);
    });
  }, [live, B, index]);
  // A window seen through it is only right at rest.
  const shown = useAnimatedStyle(() => ({ opacity: apart.get()?.far && Math.abs(camera.get() - index) > 0.001 ? 0 : 1 }));
  return (
    <Animated.View testID="layer-live" pointerEvents="none" style={[{ position: 'absolute', left: at.x * B, top: at.y * B, width: at.w * B, height: at.h * B }, shown]}>
      <Canvas android={{ surfaceType: 'TextureView' }} pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Picture picture={picture} />
      </Canvas>
    </Animated.View>
  );
}

/** The things in front of the wall, or the views behind it. It moves as a view, so nothing is drawn while it does. */
function Layer({ kind, at, B, apart, style, onLaid }: {
  kind: 'near' | 'far'; at: Rect; B: number; apart: SharedValue<Apart | null>; style: ReturnType<typeof useAnimatedStyle>; onLaid: () => void;
}) {
  const picture = useDerivedValue(() => {
    const layers = apart.get();
    return createPicture((canvas) => {
      const on = (r: Rect) => Skia.XYWHRect((r.x - at.x) * B, (r.y - at.y) * B, r.w * B, r.h * B);
      if (kind === 'near' && layers?.near) {
        const { things } = layers.near;
        canvas.drawImageRectOptions(things, Skia.XYWHRect(0, 0, things.width(), things.height()), on(layers.near.at), FilterMode.Nearest, MipmapMode.None, PLAIN);
      }
      if (kind === 'far') for (const v of layers?.far?.views ?? []) {
        // Beyond its edges a view goes on as its own mirror image.
        const r = on(v.at), scale = r.width / v.image.width(), paint = Skia.Paint();
        paint.setShader(v.image.makeShaderOptions(TileMode.Mirror, TileMode.Mirror, FilterMode.Nearest, MipmapMode.None, Skia.Matrix().translate(r.x, r.y).scale(scale, scale)));
        canvas.drawRect(Skia.XYWHRect(0, r.y, at.w * B, r.height), paint);
      }
    });
  }, [kind, at, B]);
  return (
    <Animated.View testID={`layer-${kind}`} pointerEvents="none" onLayout={onLaid} style={[{ position: 'absolute', left: at.x * B, top: at.y * B, width: at.w * B, height: at.h * B }, style]}>
      <Canvas android={{ surfaceType: 'TextureView' }} pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Picture picture={picture} />
      </Canvas>
    </Animated.View>
  );
}

/** A text frame. It moves with the control it stands on, by the same press, and with its piece when the page changes. */
function Line({ t, B, index, carried, looks, playing, age, still, read }: {
  t: Words; B: number; index: number; carried: Stage['carried']; looks: SharedValue<Looks>;
  playing: SharedValue<{ moves: Moves; from: number } | null>; age: SharedValue<number>; still: SharedValue<number>;
  /** How it is read over anything, when it is to be. */
  read: RevealLook | null;
}) {
  const { movedBy, node } = t;
  const sunk = useAnimatedStyle(() => {
    const p = carried.get(), go = playing.get()?.moves.texts[node], since = go ? age.get() : 0;
    const look = p && p.place === index && movedBy.includes(p.id) ? looks.get()[p.id] : undefined;
    const way = go?.change === 'move' ? offsetAt(go, since) : { x: 0, y: 0 };
    return {
      opacity: go?.change === 'add' ? Math.min(1, since / TIMING.pop) : 1,
      transform: [{ translateX: ((look?.image ? look.offset.x : 0) + way.x) * B }, { translateY: ((look?.image ? look.offset.y : 0) + way.y) * B }],
    };
  }, [movedBy, node, index, B]);
  const style: TextStyle = { fontFamily: t.family, fontSize: t.size, fontWeight: t.weight, color: read ? read.outline : t.ink, textAlign: t.align };
  const glyphs = (more: TextStyle, key?: string) => (
    <Text key={key} numberOfLines={t.maxLines} android_hyphenationFrequency="normal" style={[style, more]}>{t.text}</Text>
  );
  const behind = (key: string, at: { x: number; y: number }, child: ReactNode) => (
    <View key={key} aria-hidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, { justifyContent: 'center', transform: [{ translateX: at.x }, { translateY: at.y }] }]}>{child}</View>
  );
  const content = t.photo
    ? <Photo accessible accessibilityLabel={t.photo.label} source={{ uri: t.photo.uri }} resizeMode="contain" style={{ flex: 1 }} />
    : <>
      {t.edge && !read ? outlineOffsets(DENSITY).map(([x, y]) => behind(`${x},${y}`, { x, y }, glyphs({ color: t.edge! }))) : null}
      {read ? behind('glow', { x: 0, y: 0 }, glyphs({ textShadowColor: read.outline, textShadowRadius: 8 })) : null}
      {glyphs(read ? { textShadowColor: read.outline, textShadowRadius: 2 } : t.glow ? { textShadowColor: t.glow, textShadowRadius: 4 } : {})}
    </>;
  const box: TextStyle = { width: t.w * B, height: t.h * B, justifyContent: 'center', overflow: 'hidden', backgroundColor: read?.plate };
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: t.x * B, top: t.y * B, width: t.w * B, height: t.h * B }, sunk]}>
      {t.shows && !read
        ? <View accessible accessibilityLabel={t.photo?.label ?? t.text} style={StyleSheet.absoluteFill}>
          <FrameClip B={B} box={{ x: 0, y: 0, w: t.w, h: t.h }} rects={t.shows} ticks={[0]} tick={still} animated={false}><View style={box}>{content}</View></FrameClip>
        </View>
        : <View style={box}>{content}</View>}
    </Animated.View>
  );
}

/** A field she lets the user write in. Until the room is live it only shows what stands in it. */
function Writing({ field, B, shown, room, instance, fields, onFocus }: {
  field: Field; B: number; shown: Shown; room: RoomContextValue | null; instance: string | null;
  fields: React.RefObject<Map<string, { focus(): void }>>; onFocus: (on: boolean) => void;
}) {
  const { id, at, label, ink } = field;
  const [focused, setFocused] = useState(false);
  const node = room && instance ? room.store.getNode(`${instance}/${id}`) : undefined;
  // The field is known by the place's own name for it.
  const [inputs] = useState(() => ({ current: { set: (_: string, input: { focus(): void }) => void fields.current.set(id, input), delete: () => fields.current.delete(id) } }));
  return (
    <View pointerEvents={focused ? 'box-none' : 'none'} style={{ position: 'absolute', left: at.x * B, top: at.y * B, width: at.w * B, height: at.h * B, overflow: 'hidden', justifyContent: 'center' }}>
      {node && room ? (
        <RoomContext.Provider value={room}>
          <Entry node={node} inputs={inputs} label={label} colour={ink} focus={(on) => {
            setFocused(!!on);
            onFocus(!!on);
          }} />
        </RoomContext.Provider>
      ) : <Text numberOfLines={label.maxLines} style={{ fontFamily: label.family, fontSize: label.size, color: ink, textAlign: label.align }}>{label.text || (shown.nodes.get(id)?.props.placeholder as string | undefined)}</Text>}
    </View>
  );
}

/** The controls for screen readers and keyboards. Fingers are answered on the UI thread and never reach these. */
function Reachable({ shown, room, instance, onActivate }: { shown: Shown; room: RoomContextValue | null; instance: string | null; onActivate: (id: string) => void }) {
  const format = useSegments();
  const { nodes, words, B } = shown;
  return (
    <>
      {[...shown.controls, ...shown.idle.filter(({ id }) => nodes.get(id)!.type !== 'input')].map((c) => {
        const node = nodes.get(c.id)!, toggle = node.type === 'checkbox' || node.type === 'switch', disabled = !!node.props.disabled;
        // A field is a control by itself.
        if (node.type === 'input') return null;
        const music = node.type === 'tap-area' ? room?.wallTap?.(`${instance ?? ''}/${c.id}`) : undefined;
        const label = music?.label ?? (formatProp(node.props.label, format) || words.find((t) => t.node === c.id)?.text), checked = !!(node.props.checked || node.props.on);
        return (
          <View key={c.id} pointerEvents="none" style={{ position: 'absolute', left: c.x * B, top: c.y * B, width: c.w * B, height: c.h * B }}>
            <Pressable testID={`control-${c.id}`} accessibilityRole={toggle ? (node.type as 'checkbox' | 'switch') : 'button'} accessibilityLabel={label}
              aria-disabled={disabled} aria-checked={toggle ? checked : undefined} disabled={disabled}
              accessibilityState={{ disabled, ...(toggle && { checked }) }}
              style={{ flex: 1 }} onPress={() => onActivate(c.id)} />
            {music ? <WallLight light={music.light} B={B} /> : null}
          </View>
        );
      })}
    </>
  );
}
