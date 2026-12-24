/**
 * The bar (docs/ui/design_world_engine.md §4.4, navigation §5.4): glass with a
 * drop of water that flows from icon to icon, a function of the camera while a
 * finger moves it. Drop and icons are one drawing, so they never come apart.
 */
import { BlurView } from 'expo-blur';
import { Canvas, FilterMode, MipmapMode, PaintStyle, Picture, Skia, StrokeCap, TileMode, createPicture, vec, type SkImage, type SkPath } from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, useManualGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { resolveArt } from '../blocks/stageA';
import type { Art, StylePack } from '../blocks/types';
import { Text } from '../design/components';
import { useTheme } from '../design/theme';
import { radius, shadow, space } from '../design/tokens';
import { useT } from '../i18n';
import { makeImage } from '../render/blocks/CanvasTiles';
import { covered, dropAt, neck, rise } from './drop';
import { clamp } from './springs';
import { goTo, SLOP_PT, type Stage } from './stage';

export const BAR_HEIGHT = 64;
const PAD = 8;
const TAB = 48;
/** How far the drop stands out of the bar when it rests. */
const RAISED = 14;
/** Room around the bar for the drop's shadow. */
const MARGIN = 12 + RAISED;
/** So far down it is out of sight. */
const BELOW = 2 * BAR_HEIGHT + MARGIN;
/** Points a cell of an icon. */
const CELL = 2;
/** `#` in the icon's colour, `o` in its light. */
const ICONS = {
  sun: ['......#......', '.#....#....#.', '..#.......#..', '....#####....', '...#oo####...', '...#o#####...', '##.#######.##', '...#######...', '...#######...', '....#####....', '..#.......#..', '.#....#....#.', '......#......'],
  heart: ['..###...###..', '.#####.#####.', '##oo#########', '##o##########', '#############', '.###########.', '..#########..', '...#######...', '....#####....', '.....###.....', '......#......'],
  home: ['......#......', '.....###.....', '....#####....', '...#######...', '..#########..', '.###########.', '#############', '..#########..', '..##ooo####..', '..##ooo#oo#..', '..##ooo#oo#..', '..##ooo####..', '..##ooo####..'],
  chat: ['..#########..', '.###########.', '#############', '#############', '##oo#oo#oo###', '##oo#oo#oo###', '#############', '.###########.', '..#########..', '..###........', '..##.........'],
};
export type BarIcon = keyof typeof ICONS;
const LIT: Record<BarIcon, string> = { sun: '#E58A2B', heart: '#E5506D', chat: '#3F8F6B', home: '#4F7FB8' };
const REST_INK = '#76503F', REST_LIGHT = '#F7E3CF', LIT_LIGHT = '#FFF6E8';

/** An icon's cells of one kind as a path around (0, 0), centred by what is drawn. */
function cellsOf(icon: BarIcon, kind: '#' | 'o'): SkPath {
  const rows = ICONS[icon], path = Skia.PathBuilder.Make();
  rows.forEach((row, y) => [...row].forEach((c, x) => {
    if (c === kind) path.addRect(Skia.XYWHRect((x - row.length / 2) * CELL, (y - rows.length / 2) * CELL, CELL, CELL));
  }));
  return path.build();
}
function water() {
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  paint.setShader(Skia.Shader.MakeLinearGradient(vec(0, 4), vec(0, 60), ['#FFFFFF', '#FFF9F1', '#FFE9DC'].map((c) => Skia.Color(c)), [0, 0.55, 1], TileMode.Clamp));
  paint.setImageFilter(Skia.ImageFilter.MakeDropShadow(0, 4, 5, 5, Skia.Color('rgba(110,60,40,0.32)'), null));
  return paint;
}
function shine() {
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeWidth(2.5);
  paint.setStrokeCap(StrokeCap.Round);
  paint.setColor(Skia.Color('#FFFFFF'));
  return paint;
}

/** `art`: a room of hers may have an icon of her own. */
export interface BarItem {
  icon: BarIcon; art?: Art; label: string;
  /** What a screen reader says, with whatever waits there. */
  spoken: string;
  /** A message of hers is unread, or something she built has not been seen. */
  mark?: 'unread' | 'built';
}

/** An icon of hers as a picture, a pixel a cell. */
function pictureOf(art: Art, pack: StylePack): SkImage | null {
  const { w, h, cells } = resolveArt(art, pack), bytes = new Uint8Array(4 * w * h);
  cells.forEach((cell, i) => {
    if (cell) bytes.set([...[1, 3, 5].map((at) => parseInt(cell.colour.slice(at, at + 2), 16)), 255], 4 * i);
  });
  return w && h ? makeImage({ w, h, bytes }) : null;
}
/** How long a finger rests on an entry before it is named. */
const NAMED_MS = 500;
/** An icon of hers is so many points wide and high at most. */
const ART_PT = 26;

export function DockView({ stage, items, selected, pack, width, blur, raised, behind, onAgain }: {
  stage: Stage; items: readonly BarItem[]; /** The place the user is in. */ selected: number; pack: StylePack; width: number; blur: boolean; raised: boolean;
  /** The entry of the place in front was tapped. */
  onAgain: () => void;
  /** What the glass blurs on Android. */
  behind?: ComponentProps<typeof BlurView>['blurTarget'];
}) {
  const t = useT();
  const s = useTheme().semantic;
  const count = items.length;
  const { head, tail, size, own, bar, goal } = stage;
  // It comes up with the light: nothing can be chosen before there is something to see.
  const up = useAnimatedStyle(() => ({ transform: [{ translateY: BELOW * (1 - bar.get()) }] }));
  const icons = useSharedValue<{ ink: SkPath; light: SkPath; lit: string; own: SkImage | null }[]>([]);
  const paints = useSharedValue<{ water: ReturnType<typeof water>; shine: ReturnType<typeof shine> } | null>(null);
  // A mark or a new word changes no icon.
  const drawn = JSON.stringify(items.map(({ icon, art }) => [icon, art]));
  const looks = useMemo(() => JSON.parse(drawn).map(([icon, art]: [BarIcon, Art | undefined]) => ({ icon, art })) as Pick<BarItem, 'icon' | 'art'>[], [drawn]);
  useEffect(() => {
    icons.set(looks.map(({ icon, art }) => ({ ink: cellsOf(icon, '#'), light: cellsOf(icon, 'o'), lit: LIT[icon], own: art ? pictureOf(art, pack) : null })));
    paints.set({ water: water(), shine: shine() });
  }, [looks, pack, icons, paints]);

  const picture = useDerivedValue(() => {
    const { rtl } = size.get(), p = paints.get();
    const slot = (i: number) => {
      const x = PAD + ((width - 2 * PAD) * (i + 0.5)) / count;
      return rtl ? width - x : x;
    };
    const drop = dropAt(slot(head.get()), slot(tail.get()));
    // It dives into the bar to travel and comes up again where it arrives.
    const up = raised ? RAISED * rise(drop) : 0, y = BAR_HEIGHT / 2 - up;
    return createPicture((canvas) => {
      if (!p) return;
      canvas.translate(MARGIN, MARGIN);
      const body = Skia.PathBuilder.Make();
      body.addCircle(drop.x1, y, drop.r1);
      body.addCircle(drop.x2, y, drop.r2);
      const between = Skia.Path.MakeFromSVGString(neck(drop, y) || 'M0 0');
      // One layer, so the shadow falls from the whole drop and not from its parts onto each other.
      canvas.saveLayer(p.water);
      const plain = p.water.copy();
      plain.setImageFilter(null);
      canvas.drawPath(body.build(), plain);
      if (between) canvas.drawPath(between, plain);
      canvas.restore();
      const gleam = (x: number, r: number, alpha: number) => {
        const q = r - 5, arc = Skia.Path.MakeFromSVGString(`M${x - q * 0.94} ${y - q * 0.34}A${q} ${q} 0 0 1 ${x - q * 0.34} ${y - q * 0.94}`);
        const paint = p.shine.copy();
        paint.setAlphaf(alpha);
        if (arc) canvas.drawPath(arc, paint);
      };
      gleam(drop.x1, drop.r1, 1);
      const apart = clamp(Math.abs(drop.x1 - drop.x2) / 20, 0, 1);
      if (apart > 0) gleam(drop.x2, drop.r2, apart);
      icons.get().forEach(({ ink, light, lit, own: hers }, i) => {
        const k = covered(drop, slot(i));
        canvas.save();
        // An icon stands in the middle of the drop: raised as far as that is.
        canvas.translate(slot(i), BAR_HEIGHT / 2 - up * k);
        canvas.scale(1 + 0.1 * k, 1 + 0.1 * k);
        if (hers) {
          const scale = Math.min(CELL, ART_PT / Math.max(hers.width(), hers.height())), wide = hers.width() * scale, high = hers.height() * scale;
          canvas.drawImageRectOptions(hers, Skia.XYWHRect(0, 0, hers.width(), hers.height()), Skia.XYWHRect(-wide / 2, -high / 2, wide, high), FilterMode.Nearest, MipmapMode.None);
          canvas.restore();
          return;
        }
        const layer = (inkOf: string, lightOf: string, alpha: number) => {
          if (alpha <= 0) return;
          for (const [path, colour] of [[ink, inkOf], [light, lightOf]] as const) {
            const paint = Skia.Paint();
            paint.setColor(Skia.Color(colour));
            paint.setAlphaf(alpha);
            canvas.drawPath(path, paint);
          }
        };
        layer(REST_INK, REST_LIGHT, 1 - k);
        layer(lit, LIT_LIGHT, k);
        canvas.restore();
      });
    });
  }, [raised, width, count]);

  // The bar gives a new goal at any time, also while the world moves.
  const start = useSharedValue<{ id: number; x: number; y: number } | null>(null);
  /** The entry a finger rests on is named, and lifting it does nothing more. */
  const named = useSharedValue(false);
  const [tip, setTip] = useState<number | null>(null);
  const naming = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(naming.current), []);
  const touched = (i: number) => {
    clearTimeout(naming.current);
    if (i < 0) return;
    naming.current = setTimeout(() => {
      named.set(true);
      setTip(i);
      naming.current = setTimeout(() => setTip(null), 1500);
    }, NAMED_MS);
  };
  const lifted = () => {
    if (tip === null) clearTimeout(naming.current);
  };
  const entry = (x: number) => {
    'worklet';
    const from = size.get().rtl ? width - x : x;
    return clamp(Math.floor(((from - PAD) / (width - 2 * PAD)) * count), 0, count - 1);
  };
  const gesture = useManualGesture({
    onTouchesDown: (e) => {
      'worklet';
      const touch = e.changedTouches[0];
      if (start.get() || !touch) return;
      start.set({ id: touch.id, x: touch.x, y: touch.y });
      named.set(false);
      scheduleOnRN(touched, entry(touch.x));
    },
    onTouchesUp: (e) => {
      'worklet';
      const from = start.get(), touch = e.changedTouches.find((c) => c.id === from?.id);
      if (!from || !touch) return;
      start.set(null);
      scheduleOnRN(lifted);
      if (named.get()) return;
      // A finger that slid off its icon meant something else.
      if (Math.abs(touch.x - from.x) > TAB / 2 || Math.abs(touch.y - from.y) > TAB / 2 + SLOP_PT) return;
      if (own.get().finger) return;
      const to = entry(from.x);
      if (to === goal.get()) scheduleOnRN(onAgain);
      goTo(stage, to);
    },
    onFinalize: () => {
      'worklet';
      start.set(null);
    },
  });

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View testID="world-dock" role="tablist" aria-label={t('shell.dock')} style={[{ width, height: BAR_HEIGHT, borderRadius: BAR_HEIGHT / 2, boxShadow: '0px 12px 28px rgba(90,50,30,0.22), 0px 2px 5px rgba(90,50,30,0.18)' }, up]}>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.glass, { backgroundColor: blur ? 'rgba(255,250,241,0.42)' : 'rgba(255,248,238,0.9)' }]}>
          {blur ? <BlurView intensity={36} tint="light" style={StyleSheet.absoluteFill}
            {...(Platform.OS === 'android' && { blurTarget: behind, blurMethod: 'dimezisBlurViewSdk31Plus' as const })} /> : null}
          <View style={[StyleSheet.absoluteFill, styles.rim]} />
        </View>
        <Canvas android={{ surfaceType: 'TextureView' }} pointerEvents="none" style={styles.drop}>
          <Picture picture={picture} />
        </Canvas>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { flexDirection: 'row', paddingHorizontal: PAD }]}>
          {items.map(({ spoken, mark }, i) => (
            <Pressable key={i} role="tab" aria-label={spoken} aria-selected={i === selected} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
              onPress={() => {
                if (i === selected) onAgain();
                scheduleOnUI(goTo, stage, i);
              }}>
              {mark && i !== selected ? (
                <View testID={mark === 'unread' ? 'dock-unread' : 'dock-built'} style={{
                  position: 'absolute', top: BAR_HEIGHT / 2 - 18, left: '50%', marginLeft: 8, width: 9, height: 9,
                  backgroundColor: s[mark === 'unread' ? 'status-danger' : 'accent-her'], borderWidth: 1, borderColor: s['surface-raised'],
                }} />
              ) : null}
            </Pressable>
          ))}
        </View>
        {tip !== null && items[tip] ? (
          <View pointerEvents="none" style={{ position: 'absolute', bottom: BAR_HEIGHT + RAISED + space.s, alignSelf: 'center', backgroundColor: s['surface-raised'],
            borderRadius: radius.s, paddingHorizontal: space.s, paddingVertical: space.xs, boxShadow: shadow.s }}>
            <Text role="label">{items[tip].label}</Text>
          </View>
        ) : null}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  drop: { position: 'absolute', top: -MARGIN, bottom: -MARGIN, left: -MARGIN, right: -MARGIN },
  glass: { borderRadius: BAR_HEIGHT / 2, overflow: 'hidden' },
  rim: { borderRadius: BAR_HEIGHT / 2, boxShadow: 'inset 0px 1px 0px rgba(255,255,255,0.95), inset 0px -1px 0px rgba(120,70,50,0.18), inset 0px 0px 0px 1px rgba(255,255,255,0.35)' },
});
