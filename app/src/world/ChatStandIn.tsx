/** Chat's place in the row, until the engine carries the real one (docs/ui/design_world_engine.md §7.5). */
import { View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { Text } from '../design/components';
import { useTheme } from '../design/theme';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import type { Stage } from './stage';

export function ChatStandIn({ stage, index, width, height, top }: { stage: Stage; index: number; width: number; height: number; top: number }) {
  const t = useT();
  const { semantic } = useTheme();
  const { at, size } = stage;
  const moved = useAnimatedStyle(() => {
    const { w, rtl } = size.get(), d = index - at.get();
    return { transform: [{ translateX: (rtl ? -d : d) * w }], opacity: Math.abs(d) < 1 ? 1 : 0 };
  });
  return (
    <Animated.View style={[{ position: 'absolute', top: 0, left: 0, width, height, backgroundColor: semantic['surface-page'] }, moved]}>
      <View style={{ flex: 1, paddingTop: top + 64, paddingHorizontal: space.l, gap: space.s }}>
        <Text role="title">{t('shell.chat')}</Text>
        <Text color="muted">{t('shell.world_chat')}</Text>
      </View>
    </Animated.View>
  );
}
