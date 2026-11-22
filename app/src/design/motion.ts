/**
 * Motion helpers built on the motion tokens (docs/ui/design_visual_system.md §4.1, §5).
 * Every transition uses a token duration and easing; with the system's
 * reduce-motion setting on, transitions jump to their end state.
 */
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform } from 'react-native';

import { motion } from './tokens';

export type Duration = 'quick' | 'base' | 'gentle';
export type Curve = 'easeOut' | 'spring';

/** Native driver for transform/opacity where available (not on web). */
export const NATIVE = Platform.OS !== 'web';

/** Last known system setting, shared so later mounts know it at once. null = not read yet. */
let knownReduced: boolean | null = null;

/**
 * Whether animations must be skipped. Until the system setting has been read
 * this is true, so nothing starts animating before the answer arrives.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean | null>(knownReduced);
  useEffect(() => {
    let alive = true;
    const update = (v: boolean) => {
      knownReduced = v;
      if (alive) setReduced(v);
    };
    AccessibilityInfo.isReduceMotionEnabled().then(update).catch(() => update(false));
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', update);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduced ?? true;
}

/** Test hook: forget the cached system setting. */
export function __resetReducedMotionForTests(): void {
  knownReduced = null;
}

const easing = (curve: Curve) => {
  const [x1, y1, x2, y2] = motion[curve];
  return Easing.bezier(x1, y1, x2, y2);
};

/**
 * An animated value that follows `target` with a token transition.
 * `native` must be false when the value drives colors or layout.
 */
export function useTransition(target: number, duration: Duration, curve: Curve = 'easeOut', native = false): Animated.Value {
  const reduced = useReducedMotion();
  const [value] = useState(() => new Animated.Value(target));
  useEffect(() => {
    if (reduced) {
      value.setValue(target);
      return;
    }
    const anim = Animated.timing(value, {
      toValue: target,
      duration: motion[duration],
      easing: easing(curve),
      useNativeDriver: native && NATIVE,
    });
    anim.start();
    return () => anim.stop();
  }, [target, duration, curve, native, reduced, value]);
  return value;
}

/**
 * `pop` preset: scale from 0 to 1 with the spring curve when mounted (or when
 * `key` changes). Whether to animate is decided at that moment; if the
 * reduce-motion setting is not known yet, the final state shows at once.
 */
export function usePop(key: unknown = 0): Animated.Value {
  const reduced = useReducedMotion();
  const [value] = useState(() => new Animated.Value(0));
  const reducedRef = useRef(reduced);
  useEffect(() => {
    reducedRef.current = reduced;
    if (reduced) value.setValue(1);
  }, [reduced, value]);
  useEffect(() => {
    if (reducedRef.current) {
      value.setValue(1);
      return;
    }
    value.setValue(0);
    const anim = Animated.timing(value, { toValue: 1, duration: motion.base, easing: easing('spring'), useNativeDriver: NATIVE });
    anim.start();
    return () => anim.stop();
  }, [key, value]);
  return value;
}

/** Interpolate between two colors with a 0..1 value. */
export const mixColor = (v: Animated.Value, from: string, to: string) =>
  v.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
