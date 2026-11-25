import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BackButton, HEADER_ROW } from '../shell/chrome';

/** The component gallery and sample rooms, development builds only (docs/ui/design_navigation.md §3). */
export default function Dev() {
  const safe = useSafeAreaInsets();
  if (!__DEV__) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- strip the gallery from production bundles
  const { Gallery } = require('../dev/Gallery') as typeof import('../dev/Gallery');
  return (
    <View style={{ flex: 1, paddingTop: safe.top + HEADER_ROW }}>
      <Gallery />
      <BackButton />
    </View>
  );
}
