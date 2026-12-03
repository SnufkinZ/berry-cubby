import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BlocksDemoLoader } from '../dev/BlocksDemoLoader';
import { ShaderSpikeLoader } from '../dev/shaderSpike/Loader';
import { TraceView } from '../dev/TraceView';
import { BackButton, HEADER_ROW } from '../shell/chrome';

/** The component gallery, sample rooms and the block canvas demo, development builds only (docs/ui/design_navigation.md §3). */
export default function Dev() {
  const safe = useSafeAreaInsets();
  const { tab: requested } = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<'gallery' | 'blocks' | 'pages' | 'shader' | 'trace'>(
    requested === 'blocks' || requested === 'pages' || requested === 'shader' || requested === 'trace' ? requested : 'gallery',
  );
  if (!__DEV__) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- strip the gallery from production bundles
  const { Gallery } = require('../dev/Gallery') as typeof import('../dev/Gallery');
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- development sample
  const { BlockPagesDemo } = require('../dev/BlockPagesDemo') as typeof import('../dev/BlockPagesDemo');
  return (
    <View style={{ flex: 1, paddingTop: safe.top + HEADER_ROW }}>
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, paddingBottom: 8 }}>
        {(['gallery', 'blocks', 'pages', 'shader', 'trace'] as const).map(t => (
          <Pressable key={t} onPress={() => setTab(t)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: tab === t ? '#FFE09A' : 'transparent' }}>
            <Text>{t === 'gallery' ? 'Gallery' : t === 'blocks' ? 'Blocks' : t === 'pages' ? 'Pages' : t === 'shader' ? 'Shader' : 'Trace'}</Text>
          </Pressable>
        ))}
      </View>
      {tab === 'gallery' ? <Gallery /> : tab === 'blocks' ? <BlocksDemoLoader /> : tab === 'pages' ? <BlockPagesDemo /> : tab === 'shader' ? <ShaderSpikeLoader /> : <TraceView />}
      <BackButton />
    </View>
  );
}
