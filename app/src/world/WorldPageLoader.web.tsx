import { WithSkiaWeb } from '@shopify/react-native-skia/lib/module/web';

export function WorldPage() {
  return <WithSkiaWeb opts={{ locateFile: (file: string) => `/${file}` }} getComponent={() => import('./WorldPage')} />;
}
