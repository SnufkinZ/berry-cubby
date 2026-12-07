import { Text } from 'react-native';
import type { Case } from './workload';

export type Run = { test: Case; renderer: 'skia' | 'native'; seconds: number; token: string };

export function BlockCanvasSpike(_props: { run?: Run; home: (test: Case, renderer: Run['renderer']) => void }) {
  return <Text>The block canvas benchmark runs on Android.</Text>;
}
