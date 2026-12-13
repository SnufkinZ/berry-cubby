import { Link, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BlocksDemoLoader } from '../dev/BlocksDemoLoader';
import { ShaderSpikeLoader } from '../dev/shaderSpike/Loader';
import { TraceView } from '../dev/TraceView';
import { recordDemo } from '../demo/session';
import { useT } from '../i18n';
import { BackButton, HEADER_ROW } from '../shell/chrome';

/** The component gallery, sample rooms and the block canvas demo, development builds only (docs/ui/design_navigation.md §3). */
export default function Dev() {
  const safe = useSafeAreaInsets();
  const t = useT();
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
        {(['gallery', 'blocks', 'pages', 'shader', 'trace'] as const).map(name => (
          <Pressable key={name} onPress={() => setTab(name)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: tab === name ? '#FFE09A' : 'transparent' }}>
            <Text>{name === 'gallery' ? 'Gallery' : name === 'blocks' ? 'Blocks' : name === 'pages' ? 'Pages' : name === 'shader' ? 'Shader' : 'Trace'}</Text>
          </Pressable>
        ))}
        {Platform.OS === 'web'
          ? (['en', 'zh'] as const).map((language) => (
            // The demo's recordings are made here, with the author's key (design_agent §4.10).
            <Pressable key={language} onPress={() => recordDemo(language)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 }}>
              <Text>{t(language === 'en' ? 'demo.record_en' : 'demo.record_zh')}</Text>
            </Pressable>
          ))
          : null}
        {Platform.OS === 'web' ? (
          // Lines 1 to 3 play from the shipped recording; line 4 on is taken live.
          <Pressable onPress={() => recordDemo('en', 3)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 }}>
            <Text>{t('demo.record_en_from', { line: 4 })}</Text>
          </Pressable>
        ) : null}
        <Link href="/block-canvas-spike" style={{ paddingHorizontal: 12, paddingVertical: 6 }}>Canvas benchmark</Link>
      </View>
      {tab === 'gallery' ? <Gallery /> : tab === 'blocks' ? <BlocksDemoLoader /> : tab === 'pages' ? <BlockPagesDemo /> : tab === 'shader' ? <ShaderSpikeLoader /> : <TraceView />}
      <BackButton />
    </View>
  );
}
