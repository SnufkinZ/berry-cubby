import { type ReactNode } from 'react';
import { View, type TextStyle } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

export function LitGlyphs({
  colours,
  tick,
  style,
  text,
  maxLines,
}: {
  colours: string[];
  tick: SharedValue<number>;
  style: TextStyle;
  text: string;
  maxLines?: number;
}) {
  const ink = useAnimatedStyle(() => ({ color: colours[tick.value] ?? colours[0] }));
  return (
    <Animated.Text numberOfLines={maxLines} android_hyphenationFrequency="normal" style={[style, ink]}>
      {text}
    </Animated.Text>
  );
}

type Box = { x: number; y: number; w: number; h: number };
/** Clip native text and its reveal to exposed cells, without a second GPU surface. */
export function frameClips(box: Box, masks: number[][], width: number) {
  const variants = new Map<string, { ticks: number[]; rects: Box[] }>();
  masks.forEach((mask, tick) => {
    // A group mask can also contain a sibling note's covered cells. Only this
    // frame's own cells determine whether it needs another clipping layer.
    const local = mask.filter((cell) => {
      const x = (cell % width) - box.x;
      const y = Math.floor(cell / width) - box.y;
      return x >= 0 && x < box.w && y >= 0 && y < box.h;
    });
    const key = local.join(',');
    const cached = variants.get(key);
    if (cached) {
      cached.ticks.push(tick);
      return;
    }
    const hidden = new Set(local);
    const rects: Box[] = [];
    let prior = new Map<string, Box>();
    for (let y = 0; y < box.h; y++) {
      const next = new Map<string, Box>();
      for (let x = 0; x < box.w; ) {
        if (hidden.has((y + box.y) * width + x + box.x)) {
          x++;
          continue;
        }
        const start = x++;
        while (x < box.w && !hidden.has((y + box.y) * width + x + box.x)) x++;
        const k = start + ',' + x;
        let rect = prior.get(k);
        if (rect) rect.h++;
        else {
          rect = { x: start, y, w: x - start, h: 1 };
          rects.push(rect);
        }
        next.set(k, rect);
      }
      prior = next;
    }
    variants.set(key, { ticks: [tick], rects });
  });
  return [...variants.values()];
}

interface FrameClipProps {
  box: Box;
  B: number;
  rects: Box[];
  ticks: number[];
  tick: SharedValue<number>;
  animated: boolean;
  children: ReactNode;
}

function VisibleOnTicks({ ticks, tick, children, box, B }: Omit<FrameClipProps, 'animated' | 'rects'>) {
  const style = useAnimatedStyle(() => ({ opacity: ticks.includes(tick.value) ? 1 : 0 }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        { position: 'absolute', left: box.x * B, top: box.y * B, width: box.w * B, height: box.h * B },
        style,
      ]}
    >
      {children}
    </Animated.View>
  );
}

export function FrameClip({ box, B, rects, ticks, tick, animated, children }: FrameClipProps) {
  const regions = rects.map((r) => (
    <View
      key={r.x + ',' + r.y}
      style={{
        position: 'absolute',
        left: r.x * B,
        top: r.y * B,
        width: r.w * B,
        height: r.h * B,
        overflow: 'hidden',
      }}
    >
      <View
        style={{ position: 'absolute', left: -r.x * B, top: -r.y * B, width: box.w * B, height: box.h * B }}
      >
        {children}
      </View>
    </View>
  ));
  if (animated)
    return (
      <VisibleOnTicks tick={tick} ticks={ticks} box={box} B={B}>
        {regions}
      </VisibleOnTicks>
    );
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', left: box.x * B, top: box.y * B, width: box.w * B, height: box.h * B }}
    >
      {regions}
    </View>
  );
}
