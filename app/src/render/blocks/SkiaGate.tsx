/** In a browser the drawing engine is a download of its own. What draws waits for it here; a failed download offers Retry. */
import { LoadSkiaWeb } from '@shopify/react-native-skia/lib/module/web';
import { useEffect, useState, type ComponentType } from 'react';
import { View } from 'react-native';

import { Button, Text } from '../../design/components';
import { space } from '../../design/tokens';
import { useT } from '../../i18n';

const wasmFile = 'canvaskit.wasm';
let loading: Promise<void> | undefined;

async function start() {
  if (globalThis.CanvasKit !== undefined) return;
  // Skia retains its initialization promise. Check the response before
  // handing it to Skia so a missing or misrouted asset can still be retried.
  const response = await fetch(`/${wasmFile}`);
  if (!response.ok) throw new Error(`CanvasKit download failed (${response.status})`);
  const file = await response.blob();
  const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (String.fromCharCode(...header) !== '\0asm') throw new Error('canvaskit.wasm is not served');
  const wasm = URL.createObjectURL(file.slice(0, file.size, 'application/wasm'));
  try {
    await LoadSkiaWeb({ locateFile: (name) => (name === wasmFile ? wasm : `/${name}`) });
  } finally {
    URL.revokeObjectURL(wasm);
  }
}
const loadSkia = () => (loading ??= start().catch((error) => {
  loading = undefined;
  throw error;
}));

/** A component that draws, once the engine and its own module are there. */
export function drawnWith<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  let ready: ComponentType<P> | undefined;
  return function Drawn(props: P) {
    const t = useT();
    const [Page, setPage] = useState(() => ready);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
      if (Page) return;
      let mounted = true;
      loadSkia().then(load).then(
        (module) => {
          ready = module.default;
          if (mounted) setPage(() => module.default);
        },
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
  };
}
