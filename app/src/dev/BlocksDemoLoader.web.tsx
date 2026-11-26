/**
 * Loads the block canvas demo on the web. Skia's CanvasKit
 * (public/canvaskit.wasm) must load before any module that touches Skia, so
 * the demo is imported lazily.
 */
import { WithSkiaWeb } from '@shopify/react-native-skia/lib/module/web';
import { Text } from 'react-native';

export function BlocksDemoLoader() {
  return (
    <WithSkiaWeb
      opts={{ locateFile: (file: string) => `/${file}` }}
      getComponent={() => import('./BlocksDemo')}
      fallback={<Text>Loading Skia…</Text>}
    />
  );
}
