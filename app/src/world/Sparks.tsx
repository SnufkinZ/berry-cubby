/** Blocks that fly off a struck thing. They are views of their own, so no picture is drawn again for them. */
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { MOST_BITS, type Stage } from './stage';

const HUES = ['#F2C14E', '#FFF0B8', '#C98056'];
const GRAVITY = 420;

export function Sparks({ stage, B }: { stage: Stage; B: number }) {
  return <>{Array.from({ length: MOST_BITS }, (_, i) => <Spark key={i} stage={stage} index={i} B={B} />)}</>;
}

function Spark({ stage, index, B }: { stage: Stage; index: number; B: number }) {
  const { bits, now } = stage;
  const flying = useAnimatedStyle(() => {
    const bit = bits.get()[index], at = now.get();
    if (!bit || at >= bit.until) return { opacity: 0, transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }], backgroundColor: HUES[0] };
    const t = (at - bit.from) / 1000;
    return {
      opacity: 1,
      backgroundColor: HUES[bit.hue],
      transform: [{ translateX: Math.round(bit.x + bit.vx * t) }, { translateY: Math.round(bit.y + bit.vy * t + (GRAVITY * t * t) / 2) }, { scale: bit.until - at < 150 ? 0.5 : 1 }],
    };
  });
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: 2 * B, height: 2 * B }, flying]} />;
}
