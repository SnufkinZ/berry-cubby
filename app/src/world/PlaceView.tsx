/**
 * One place on the screen (docs/ui/design_world_engine.md §4.2, §5.3): its still
 * picture in a TextureView, its text and its controls for screen readers, all
 * inside one native view that the camera moves. A press only lays the picture
 * made ahead over the still one.
 */
import { Canvas, FilterMode, MipmapMode, Picture, Skia, createPicture, type SkImage, type SkPicture } from '@shopify/react-native-skia';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedScrollHandler, useAnimatedStyle, useDerivedValue, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { useSegments } from '../render/segments';
import { makeImage } from '../render/blocks/CanvasTiles';
import { formatProp } from '../render/blocks/pageText';
import { offscreen } from './offscreen';
import type { Rect } from './painter';
import type { Place, Shown, Words } from './place';
import { noteLump } from './products';
import { pressShown, type Stage } from './stage';

interface Still { image: SkImage | null; picture: SkPicture; w: number; h: number; B: number }
interface Look { stamp: string; image: SkImage | null; area: Rect; shade: SkImage | null; shadeAt: Rect | null; offset: { x: number; y: number } }
type Looks = Record<string, Look>;
interface NewLook { id: string; stamp: string; picture: SkPicture | null; area: Rect; shade: SkImage | null; shadeAt: Rect | null; offset: { x: number; y: number } }

/** Fills an image with a part of a picture, once, on the thread that will draw it. */
function fill(picture: SkPicture, area: Rect, B: number, px: number): SkImage | null {
  'worklet';
  const target = offscreen(area.w * px, area.h * px);
  if (!target) return null;
  const canvas = target.surface.getCanvas();
  canvas.scale(px / B, px / B);
  canvas.translate(-area.x * B, -area.y * B);
  canvas.drawPicture(picture);
  target.surface.flush();
  const image = target.image();
  target.done();
  return image;
}

const PLAIN = Skia.Paint();

export function PlaceView({ place, index, stage, wall, width, height, onActivate }: {
  place: Place; index: number; stage: Stage; wall: string; width: number; height: number;
  onActivate: (id: string) => void;
}) {
  const shown = useSyncExternalStore(place.subscribe, () => place.shown, () => place.shown);
  const version = useSyncExternalStore(place.subscribe, () => place.version, () => place.version);
  const still = useSharedValue<Still | null>(null);
  const looks = useSharedValue<Looks>({});
  /** 1 once the picture and the text can appear together. */
  const whole = useSharedValue(0);
  const sent = useRef<{ picture: SkPicture | null; looks: Map<string, string> }>({ picture: null, looks: new Map() });
  // Only what a drawing reads: whatever it captures draws it again.
  const { at, own, size, scrolls, press, carried } = stage;
  const scroll = scrolls[index];

  // Text is in the native tree by now; the picture follows in the same turn of the UI thread.
  useLayoutEffect(() => {
    if (!shown) return;
    const { B, px, w, h, picture } = shown;
    const fresh: NewLook[] = [];
    for (const [id, look] of place.looks) {
      if (sent.current.looks.get(id) === look.stamp) continue;
      const shade = look.shade && makeImage({ w: look.shade.at.w, h: look.shade.at.h, bytes: look.shade.bytes });
      fresh.push({ id, stamp: look.stamp, picture: look.picture, area: look.area, shade, shadeAt: look.shade?.at ?? null, offset: look.offset });
    }
    const kept = [...place.looks.keys()];
    const next = sent.current.picture === picture ? null : picture;
    sent.current = { picture, looks: new Map([...place.looks].map(([id, look]) => [id, look.stamp])) };
    scheduleOnUI(() => {
      'worklet';
      const start = performance.now();
      const old = looks.get(), now: Looks = {};
      for (const id of kept) if (old[id]) now[id] = old[id];
      for (const { picture: pressed, ...look } of fresh) now[look.id] = { ...look, image: pressed && fill(pressed, look.area, B, px) };
      if (next) still.set({ image: fill(next, { x: 0, y: 0, w, h }, B, px), picture: next, w, h, B });
      looks.set(now);
      whole.set(1);
      if (next || fresh.length) scheduleOnRN(noteLump, 'fill', performance.now() - start);
    });
  }, [shown, version, place, still, looks, whole]);

  const picture = useDerivedValue(() => {
    const s = still.get(), p = press.get(), all = looks.get();
    const look = p && p.place === index ? all[p.id] : undefined, sunk = !!p?.sunk && !!look?.image;
    const drawn = createPicture((canvas) => {
      if (!s) return;
      const { B } = s;
      const lay = (image: SkImage, at: Rect) => {
        const from = Skia.XYWHRect(0, 0, image.width(), image.height());
        canvas.drawImageRectOptions(image, from, Skia.XYWHRect(at.x * B, at.y * B, at.w * B, at.h * B), FilterMode.Nearest, MipmapMode.None, PLAIN);
      };
      if (s.image) lay(s.image, { x: 0, y: 0, w: s.w, h: s.h });
      // Without memory for the image it is drawn directly (§7.2).
      else canvas.drawPicture(s.picture);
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
  return (
    <Animated.View testID={`place-${place.id}`} style={[{ position: 'absolute', top: 0, left: 0, width, height, backgroundColor: wall, overflow: 'hidden' }, moved]}>
      <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={1} showsVerticalScrollIndicator={false} overScrollMode="never" style={{ flex: 1 }}>
        {shown ? (
          <Animated.View style={[{ width: shown.w * shown.B, height: shown.h * shown.B, alignSelf: 'center' }, seen]}>
            <Canvas android={{ surfaceType: 'TextureView' }} pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Picture picture={picture} />
            </Canvas>
            {shown.words.map((t) => <Line key={t.node} t={t} B={shown.B} index={index} carried={carried} looks={looks} />)}
            <Reachable shown={shown} onActivate={onActivate} />
          </Animated.View>
        ) : null}
      </Animated.ScrollView>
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
