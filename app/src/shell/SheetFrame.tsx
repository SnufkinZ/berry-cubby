/**
 * A sheet (docs/ui/design_navigation.md §5.5): as high as what is on it, over the page it belongs to,
 * which stays in view. It comes up with its content, follows a finger down, and stands on the keyboard.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, Keyboard, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../design/theme';
import { motion, radius, space, withAlpha } from '../design/tokens';
import { useT } from '../i18n';
import { sheet } from './told';

/** Room above the page for the grabber. */
export const SHEET_TOP = space.l;
/** Until its height is known, this part of the screen; and never more than that. */
const FIRST = 0.4, MOST = 0.88;
/** Let go beyond this part of its height, or this fast, in points a second, it goes down. */
const FAR = 0.3, FAST = 700;
const EDGE = 3;

/** How high a sheet with this much on it is, in points. */
export const sheetHeight = (content: number | null, window: number) => Math.round(content === null ? window * FIRST : Math.min(content + SHEET_TOP, window * MOST));

export function SheetFrame({ content, colour, top, onGone, children }: {
  /** The height of what is on it; null while nobody knows. */
  content: number | null;
  colour: string;
  /** Nothing lies above it. Only then does it answer to the way back. */
  top: boolean;
  onGone: () => void; children: ReactNode;
}) {
  const t = useT();
  const colors = useTheme().semantic;
  const safe = useSafeAreaInsets();
  const { height: window } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [keyboard, setKeyboard] = useState(0);
  const height = Math.min(sheetHeight(content, window), window - keyboard - safe.top - space.s);
  const whole = !!content && content + SHEET_TOP <= height;
  /** How far down it is from where it belongs: all of its height while it is out of sight. */
  const down = useSharedValue(window), tall = useSharedValue(height), lift = useSharedValue(0), from = useSharedValue(0);
  const [curve] = useState(() => Easing.bezier(...motion.easeOut));

  useLayoutEffect(() => { tall.set(height); }, [tall, height]);
  useEffect(() => {
    if (reduced) return void down.set(0);
    // Once what is on it has been put there: work of the same moment would eat up its way.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        down.set(tall.get());
        down.set(withTiming(0, { duration: motion.base, easing: curve }));
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [down, tall, reduced, curve]);

  const gone = useRef(onGone), leaving = useRef(false);
  useEffect(() => { gone.current = onGone; });
  const close = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    Keyboard.dismiss();
    const over = () => gone.current();
    if (reduced) return over();
    down.set(withTiming(tall.get() + lift.get(), { duration: motion.base, easing: curve }, () => {
      'worklet';
      scheduleOnRN(over);
    }));
  }, [down, tall, lift, reduced, curve]);
  useEffect(() => {
    if (!top) return;
    sheet.close = close;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    const key = (e: { key: string }) => { if (e.key === 'Escape') close(); };
    const web = Platform.OS === 'web' ? globalThis.document : undefined;
    web?.addEventListener('keydown', key);
    return () => {
      if (sheet.close === close) sheet.close = null;
      back.remove();
      web?.removeEventListener('keydown', key);
    };
  }, [close, top]);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const rise = (to: number) => {
      setKeyboard(to);
      lift.set(reduced ? to : withTiming(to, { duration: motion.base, easing: curve }));
    };
    const up = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => rise(Math.max(0, window - e.endCoordinates.screenY)));
    const off = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => rise(0));
    return () => {
      up.remove();
      off.remove();
    };
  }, [window, lift, reduced, curve]);

  // Where all of it is in view there is nothing to scroll, so a finger anywhere pulls it down; else only at its top.
  const pan = usePanGesture({
    activeOffsetY: 8, failOffsetX: [-24, 24], failOffsetY: -8, maxPointers: 1,
    hitSlop: whole ? undefined : { top: 0, height: 2 * SHEET_TOP },
    onActivate: () => {
      'worklet';
      from.set(down.get());
    },
    onUpdate: (e) => {
      'worklet';
      down.set(Math.max(0, from.get() + e.translationY));
    },
    onDeactivate: (e) => {
      'worklet';
      if (down.get() > FAR * tall.get() || e.velocityY > FAST) scheduleOnRN(close);
      else down.set(withTiming(0, { duration: motion.base, easing: curve }));
    },
  });
  const moved = useAnimatedStyle(() => ({ transform: [{ translateY: down.get() - lift.get() }] }));
  const dimmed = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, down.get() / Math.max(1, tall.get())) }));
  return (
    <GestureHandlerRootView style={{ flex: 1, justifyContent: 'flex-end' }}>
      <Animated.View style={[{ position: 'absolute', inset: 0, backgroundColor: withAlpha(colors.ink, 0.38) }, dimmed]}>
        <Pressable testID="sheet-behind" role="button" aria-label={t('shell.dialog_close')} onPress={close} style={{ flex: 1 }} />
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View testID="sheet" accessibilityViewIsModal style={[{ height, backgroundColor: colour, borderTopLeftRadius: radius.l, borderTopRightRadius: radius.l, overflow: 'hidden',
          borderTopWidth: EDGE, borderColor: withAlpha(colors['surface-raised'], 0.55) }, moved]}>
          {children}
          <View testID="sheet-grabber" pointerEvents="none" style={{ position: 'absolute', top: space.s, left: 0, right: 0, alignItems: 'center' }}>
            <View style={{ width: 36, height: 5, borderRadius: radius.full, backgroundColor: colors['surface-raised'], borderWidth: 1, borderColor: colors['control-border'] }} />
          </View>
        </Animated.View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}
