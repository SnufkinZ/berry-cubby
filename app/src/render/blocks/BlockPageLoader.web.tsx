import { WithSkiaWeb } from '@shopify/react-native-skia/lib/module/web';
import type { BlockPageProps } from './BlockPage';

const load = () => import('./BlockPage');
const opts = { locateFile: (file: string) => '/' + file };
export function BlockPageLoader(props: BlockPageProps) {
  return <WithSkiaWeb opts={opts} getComponent={load} componentProps={props} />;
}
