import { useRef } from 'react';
import { Text, View, type GestureResponderEvent } from 'react-native';

export function LevelsSlider({ value, onChange, width, onTouch }: {
  value: number; onChange: (value: number) => void; width: number; onTouch: (active: boolean) => void;
}) {
  const left = useRef(0);
  const change = (n: number) => onChange(Math.min(8, Math.max(3, Math.round(n))));
  function slide(e: GestureResponderEvent, begin: boolean) {
    if (begin) {
      left.current = e.nativeEvent.pageX - e.nativeEvent.locationX;
      onTouch(true);
    }
    change(3 + 5 * (e.nativeEvent.pageX - left.current) / width);
  }
  return <>
    <Text>Light levels · {value}</Text>
    <View testID="levels-slider" accessible accessibilityRole="adjustable" accessibilityLabel="Light levels"
      accessibilityValue={{ min: 3, max: 8, now: value }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={e => change(value + (e.nativeEvent.actionName === 'increment' ? 1 : -1))}
      onStartShouldSetResponder={() => true} onResponderGrant={e => slide(e, true)}
      onResponderMove={e => slide(e, false)} onResponderRelease={() => onTouch(false)}
      onResponderTerminate={() => onTouch(false)} onResponderTerminationRequest={() => false}
      style={{ width, height: 32, justifyContent: 'center' }}>
      <View pointerEvents="none" style={{ height: 5, backgroundColor: '#87788c', borderRadius: 3 }} />
      <View pointerEvents="none" style={{ position: 'absolute', left: (value - 3) / 5 * (width - 14),
        width: 14, height: 20, borderRadius: 7, backgroundColor: '#613d56' }} />
    </View>
  </>;
}
