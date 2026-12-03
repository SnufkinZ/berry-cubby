import { LoadSkiaWeb } from '@shopify/react-native-skia/lib/module/web';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button, Text } from '../../design/components';
import { space } from '../../design/tokens';
import { useT } from '../../i18n';
import type { BlockPageProps } from './BlockPage';

type Page = typeof import('./BlockPage').default;
const opts = { locateFile: (file: string) => '/' + file };

async function load(): Promise<Page> {
  // Skia keeps a failed download for good, so whether it can be had is checked first.
  if (!('CanvasKit' in globalThis)) {
    const file = new Uint8Array(await (await fetch(opts.locateFile('canvaskit.wasm'))).arrayBuffer());
    // A server may answer a missing file with a page, so the wasm mark "\0asm" is checked.
    if (String.fromCharCode(...file.slice(0, 4)) !== '\0asm') throw new Error('canvaskit.wasm is not served');
  }
  await LoadSkiaWeb(opts);
  return (await import('./BlockPage')).default;
}

/** Loads the drawing engine; a failed download offers Retry and leaves the rest of the app alone. */
export function BlockPageLoader(props: BlockPageProps) {
  const t = useT();
  const [page, setPage] = useState<{ Page: Page } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let mounted = true;
    load().then(
      (Page) => mounted && setPage({ Page }),
      (error) => {
        console.warn('[room] the drawing engine did not load', error);
        if (mounted) setFailed(true);
      },
    );
    return () => { mounted = false; };
  }, [attempt]);
  if (page) return <page.Page {...props} />;
  if (!failed) return null;
  return (
    <View style={{ padding: space.m, paddingTop: space.xl * 3, gap: space.s, alignItems: 'center' }}>
      <Text>{t('rooms.suspended')}</Text>
      <View style={{ flexDirection: 'row' }}><Button onPress={() => { setFailed(false); setAttempt(attempt + 1); }}>{t('rooms.retry')}</Button></View>
    </View>
  );
}
