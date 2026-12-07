import { LoadSkiaWeb } from '@shopify/react-native-skia/lib/module/web';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button, Text } from '../../design/components';
import { space } from '../../design/tokens';
import { useT } from '../../i18n';
import type { BlockPageProps } from './BlockPage';

type Page = typeof import('./BlockPage').default;
const wasmFile = 'canvaskit.wasm';
let loadedPage: Page | undefined;
let loadingPage: Promise<Page> | undefined;

async function load(): Promise<Page> {
  if (globalThis.CanvasKit === undefined) {
    // Skia retains its initialization promise. Check the response before
    // handing it to Skia so a missing or misrouted asset can still be retried.
    const response = await fetch(`/${wasmFile}`);
    if (!response.ok) throw new Error(`CanvasKit download failed (${response.status})`);
    const file = await response.blob();
    const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (String.fromCharCode(...header) !== '\0asm') throw new Error('canvaskit.wasm is not served');
    const wasm = URL.createObjectURL(file.slice(0, file.size, 'application/wasm'));
    try {
      await LoadSkiaWeb({ locateFile: name => name === wasmFile ? wasm : `/${name}` });
    } finally {
      URL.revokeObjectURL(wasm);
    }
  }
  return (await import('./BlockPage')).default;
}

function loadPage() {
  loadingPage ??= load().then(page => {
    loadedPage = page;
    return page;
  }).catch(error => {
    loadingPage = undefined;
    throw error;
  });
  return loadingPage;
}

/** Loads the drawing engine; a failed download offers Retry and leaves the rest of the app alone. */
export function BlockPageLoader(props: BlockPageProps) {
  const t = useT();
  const [Page, setPage] = useState(() => loadedPage);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (Page) return;
    let mounted = true;
    loadPage().then(
      (page) => mounted && setPage(() => page),
      (error) => {
        console.warn('[room] the drawing engine did not load', error);
        if (mounted) setFailed(true);
      },
    );
    return () => { mounted = false; };
  }, [attempt, Page]);
  if (Page) return <Page {...props} />;
  if (!failed) return null;
  return (
    <View testID="room-page-ready" style={{ padding: space.m, paddingTop: space.xl * 3, gap: space.s, alignItems: 'center' }}>
      <Text>{t('rooms.suspended')}</Text>
      <View style={{ flexDirection: 'row' }}><Button onPress={() => { setFailed(false); setAttempt(attempt + 1); }}>{t('rooms.retry')}</Button></View>
    </View>
  );
}
