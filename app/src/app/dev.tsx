import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Gallery } from '../dev/Gallery';
import { BackButton, HEADER_ROW } from '../shell/chrome';

/** The component gallery and sample rooms, development builds only (docs/ui/design_navigation.md §3). */
export default function Dev() {
  const safe = useSafeAreaInsets();
  if (!__DEV__) return null;
  return (
    <View style={{ flex: 1, paddingTop: safe.top + HEADER_ROW }}>
      <Gallery />
      <BackButton />
    </View>
  );
}
