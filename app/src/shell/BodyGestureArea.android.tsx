import { requireNativeView } from 'expo';
import { StyleSheet, type ViewProps } from 'react-native';

const NativeArea = requireNativeView<ViewProps>('BodyGesture', 'BodyGestureArea');

export function BodyGestureArea() {
  return <NativeArea pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill} />;
}
