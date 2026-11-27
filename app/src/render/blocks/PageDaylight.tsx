import { Picture, type SkPicture } from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';
import type { LightingFrame } from './shaderPicture';
import { daylightPicture, type DaylightTexture } from './pageDaylightShader';

interface Props {
  reduced: boolean;
  tick: SharedValue<number>;
  clock: SharedValue<number>;
  frames: LightingFrame[];
}

export function PageDaylight(props: Props) {
  const daylight = props.frames[0]?.pageDaylight;
  return daylight ? <DaylightPass {...props} daylight={daylight} /> : null;
}

function DaylightPass({ frames, daylight, clock, tick, reduced }: Props & { daylight: DaylightTexture }) {
  const [reduce, setReduce] = useState(reduced);
  useEffect(() => {
    let watching = true;
    let changed = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', value => {
      changed = true;
      if (watching) setReduce(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (watching && !changed) setReduce(value);
    });
    return () => { watching = false; subscription?.remove(); };
  }, []);

  const material = useMemo(() => frames.map(frame => frame.drawing.inputs[0]), [frames]);
  const { w, h, B } = frames[0].drawing;
  const owner = useMemo(() => {
    if (Platform.OS !== 'web') return;
    let last: SkPicture | null = null;
    return { replace(next: SkPicture | null) { last?.dispose(); last = next; } };
  }, []);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (owner) requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!mounted.current) owner.replace(null);
      }));
    };
  }, [owner]);
  const windClock = !reduce && daylight.shade > 0 ? clock : undefined;
  const picture = useDerivedValue(() => {
    const image = daylightPicture(w, h, B, daylight, material[tick.value] ?? material[0], windClock ? windClock.value / 1000 : 0);
    owner?.replace(image);
    return image;
  });
  return <Picture picture={picture} />;
}
