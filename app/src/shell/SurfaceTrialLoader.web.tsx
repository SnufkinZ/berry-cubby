/** On the web there is one canvas; the comparison is there to check the page itself. */
import { WithSkiaWeb } from '@shopify/react-native-skia/lib/module/web';

export function SurfaceTrial() {
  return <WithSkiaWeb opts={{ locateFile: (file: string) => `/${file}` }} getComponent={() => import('./SurfaceTrial')} />;
}
