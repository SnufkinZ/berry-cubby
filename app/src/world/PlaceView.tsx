/**
 * One place on the screen (docs/ui/design_world_engine.md §4.2, §5.3): its still
 * picture in a TextureView, its text and its controls for screen readers, all
 * inside one native view that the camera moves. A press only lays the picture
 * made ahead over the still one.
 */
import { BlendMode, Canvas, FilterMode, MipmapMode, Picture, Skia, TileMode, createPicture, type SkImage } from '@shopify/react-native-skia';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { makeMutable, useAnimatedScrollHandler, useAnimatedStyle, useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import { useSegments } from '../render/segments';
import { makeImage } from '../render/blocks/CanvasTiles';
import { formatProp } from '../render/blocks/pageText';
import { PLAIN, fillPlace, letGoOf, nothingFilled, type Apart, type Filled, type Looks, type Still, type Wanted } from './fill';
import type { Rect } from './painter';
import type { Place, Shown, Words } from './place';
import type { Pours } from './pour';
import { aside, pressShown, type Stage } from './stage';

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
}
const screens = new WeakMap<Place, Screen>();
export function screenOf(place: Place): Screen {
  let screen = screens.get(place);
  if (!screen) screens.set(place, (screen = {
    there: null, still: makeMutable<Still | null>(null), looks: makeMutable<Looks>({}), apart: makeMutable<Apart | null>(null),
    filled: makeMutable<Filled>(nothingFilled()), ready: makeMutable(0), whole: makeMutable(0),
  }));
  return screen;
}

/** What of a place the user sees now: the newest, as soon as its picture is there. Only that can be touched. */
export function onScreen(place: Place): Shown | null {
  const { shown } = place, { there } = screenOf(place);
  return shown && shown.picture === there?.picture ? shown : there;
}

export function PlaceView({ place, index, stage, pours, wall, width, height, onActivate, onShown }: {
  place: Place; index: number; stage: Stage; pours: SharedValue<Pours>;
  /** The colour of its wall as long as the place does not know it itself. */
  wall: string; width: number; height: number;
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
  const { still, looks, apart, filled, ready, whole } = screen;
  // Only what a drawing reads: whatever it captures draws it again.
  const { at, own, size, scrolls, press, carried, feel } = stage;
  const scroll = scrolls[index];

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
    const { B, w, h, picture, cast } = target, { depth } = place;
    const wanted: Wanted = {
      version,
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
    scheduleOnUI(fillPlace, stage, pours, index, filled, still, looks, apart, ready, wanted, arrived, finished);
  }, [target, version, place, stage, pours, index, filled, still, looks, apart, ready, arrived, finished]);

  useLayoutEffect(onShown, [shown, onShown]);
  // The text is in the native tree by now; the picture follows in the same turn of the UI thread.
  const key = there ? keyOf(there.picture) : 0;
  useLayoutEffect(() => {
    if (!key) return;
    scheduleOnUI(() => {
      'worklet';
      const f = filled.get();
      if (f.still?.key !== key) return;
      const old = still.get();
      f.shown = key;
      still.set(f.still);
      looks.set(f.looks);
      const layers = apart.get();
      if (layers !== f.apart) {
        apart.set(f.apart);
        letGoOf(layers);
      }
      whole.set(1);
      const { there: since } = own.get();
      while (since.length <= index) since.push(0);
      if (!since[index]) since[index] = performance.now();
      // What was drawn with it holds on to it for as long as it needs.
      if (old && old !== f.still) old.image?.dispose();
    });
  }, [key, index, own, filled, still, looks, apart, whole]);

  const picture = useDerivedValue(() => {
    const s = still.get(), p = press.get(), all = looks.get(), layers = apart.get();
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
      if (!look) return;
      if (sunk) lay(look.image!, look.area);
      if (look.shade && look.shadeAt)
        lay(look.shade, { ...look.shadeAt, x: look.shadeAt.x + (sunk ? look.offset.x : 0), y: look.shadeAt.y + (sunk ? look.offset.y : 0) });
    });
    if (p && s && look && (sunk || look.shade)) pressShown(own, p, sunk);
    return drawn;
  });
  const onScroll = useAnimatedScrollHandler((e) => {
    scroll.set(e.contentOffset.y);
  });
  const moved = useAnimatedStyle(() => {
    const { w, rtl } = size.get(), d = index - at.get();
    return { transform: [{ translateX: (rtl ? -d : d) * w }], opacity: Math.abs(d) < 1 ? 1 : 0 };
  });
  const seen = useAnimatedStyle(() => ({ opacity: whole.get() }));
  const nearer = useAnimatedStyle(() => ({ transform: [{ translateX: aside({ at, size, feel }, index) }] }));
  const farther = useAnimatedStyle(() => ({ transform: [{ translateX: -aside({ at, size, feel }, index) }] }));
  // The canvases of the layers stand where the newest layers are; what is drawn on them knows its own place.
  const { near, far } = place.layersAt ?? {};
  const spare = target ? Math.ceil((MOST_DEPTH * width) / target.B) + 2 : 0;
  const farAt = useMemo(() => far && { ...far, x: far.x - spare, w: far.w + 2 * spare }, [far, spare]);
  const laid = () => scheduleOnUI(() => {
    'worklet';
    ready.set(performance.now());
  });
  return (
    <Animated.View testID={`place-${place.id}`} style={[{ position: 'absolute', top: 0, left: 0, width, height, backgroundColor: colour, overflow: 'hidden' }, moved]}>
      <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={1} showsVerticalScrollIndicator={false} overScrollMode="never" style={{ flex: 1 }}>
        {shown ? (
          <Animated.View style={[{ width: shown.w * shown.B, height: shown.h * shown.B, alignSelf: 'center' }, seen]}>
            {farAt ? <Layer kind="far" at={farAt} B={shown.B} apart={apart} style={farther} onLaid={laid} /> : null}
            <Canvas android={{ surfaceType: 'TextureView' }} pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Picture picture={picture} />
            </Canvas>
            {near ? <Layer kind="near" at={near} B={shown.B} apart={apart} style={nearer} onLaid={laid} /> : null}
            {shown.words.map((t) => <Line key={t.node} t={t} B={shown.B} index={index} carried={carried} looks={looks} />)}
            <Reachable shown={shown} onActivate={onActivate} />
          </Animated.View>
        ) : null}
      </Animated.ScrollView>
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

/** A text frame. It moves with the control it stands on, by the same press. */
function Line({ t, B, index, carried, looks }: { t: Words; B: number; index: number; carried: Stage['carried']; looks: SharedValue<Looks> }) {
  const { movedBy } = t;
  const sunk = useAnimatedStyle(() => {
    const p = carried.get();
    const look = p && p.place === index && movedBy.includes(p.id) ? looks.get()[p.id] : undefined;
    return { transform: [{ translateX: look?.image ? look.offset.x * B : 0 }, { translateY: look?.image ? look.offset.y * B : 0 }] };
  }, [movedBy, index, B]);
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: t.x * B, top: t.y * B, width: t.w * B, height: t.h * B, justifyContent: 'center', overflow: 'hidden' }, sunk]}>
      <Animated.Text numberOfLines={t.maxLines} android_hyphenationFrequency="normal"
        style={{ fontFamily: t.family, fontSize: t.size, fontWeight: t.weight, color: t.ink, textAlign: t.align }}>{t.text}</Animated.Text>
    </Animated.View>
  );
}

/** The controls for screen readers and keyboards. Fingers are answered on the UI thread and never reach these. */
function Reachable({ shown, onActivate }: { shown: Shown; onActivate: (id: string) => void }) {
  const format = useSegments();
  const { nodes, words, B } = shown;
  return (
    <>
      {shown.controls.map((c) => {
        const node = nodes.get(c.id)!;
        const toggle = node.type === 'checkbox' || node.type === 'switch';
        const label = formatProp(node.props.label, format) || words.find((t) => t.node === c.id)?.text;
        return (
          <View key={c.id} pointerEvents="none" style={{ position: 'absolute', left: c.x * B, top: c.y * B, width: c.w * B, height: c.h * B }}>
            <Pressable testID={`control-${c.id}`} accessibilityRole={toggle ? 'checkbox' : 'button'} accessibilityLabel={label}
              accessibilityState={toggle ? { checked: !!(node.props.checked || node.props.on) } : undefined}
              style={{ flex: 1 }} onPress={() => onActivate(c.id)} />
          </View>
        );
      })}
    </>
  );
}
