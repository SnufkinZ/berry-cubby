import { useLocalSearchParams, useRouter } from 'expo-router';
import { BlockCanvasSpike, type Run } from '../dev/spike/BlockCanvasSpike';
import { cases } from '../dev/spike/workload';

/** Branch-only developer route, also reachable in the benchmark release APK. */
export default function BlockCanvasSpikeRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ test?: string; renderer?: string; seconds?: string; token?: string }>();
  const test = cases.find(candidate => candidate.id === params.test);
  const renderer = params.renderer === 'native' ? 'native' : 'skia';
  const duration = Number(params.seconds) || 3;
  const seconds = Math.max(1, Math.min(5, duration));
  const run: Run | undefined = test ? { test, renderer, seconds, token: params.token || `${test.id}-${renderer}` } : undefined;
  return <BlockCanvasSpike run={run} home={(next, path) => router.setParams({ test: next.id, renderer: path, token: `${next.id}-${path}-${Date.now()}` })} />;
}
