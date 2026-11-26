import { WithSkiaWeb } from '@shopify/react-native-skia/lib/module/web';
import { Text } from 'react-native';

export function ShaderSpikeLoader() {
  return <WithSkiaWeb opts={{ locateFile: file => '/' + file }}
    componentProps={{ stillWater: new URLSearchParams(window.location.search).get('stillWater') === '1' }}
    getComponent={() => import('./ShaderSpike')} fallback={<Text>Loading Skia…</Text>} />;
}
