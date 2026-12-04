/**
 * The hidden view that measures labels for trial renders (docs/design_her_view.md §4.2).
 * Mounted once at the app root, inside the i18n and page-settings providers.
 */
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDirection, useLocale } from '../i18n';
import { MeasureLabel } from '../render/blocks/MeasureLabel';
import { PageSettings } from '../render/blocks/pageSettings';
import { columnWidth } from '../render/layout/RoomFrame';
import { useSegments } from '../render/segments';
import { setMeasurer, type LabelContext, type LabelProbe, type Measurer } from './measure';

type Size = { width: number; height: number };
let nextBatch = 0;
interface Batch {
  id: number;
  probes: readonly LabelProbe[];
  sizes: (Size | undefined)[];
  left: number;
  resolve: (sizes: Size[]) => void;
}

const cacheKey = (p: LabelProbe, language: string) => JSON.stringify([
  p.label.photo?.uri, p.label.text, p.label.size, p.label.family, p.label.weight, p.label.maxLines,
  p.maxWidth, p.fontScale ?? 'system', language,
]);

export function MeasureHost() {
  const { pack, zoom, shader, shaderPack } = useContext(PageSettings);
  const { width, height, scale, fontScale } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const locale = useLocale();
  const rtl = useDirection() === 'rtl';
  const format = useSegments();
  const [batches, setBatches] = useState<Batch[]>([]);
  const ctx = useRef<LabelContext>(null!);
  const cache = useRef(new Map<string, Size>());
  useLayoutEffect(() => {
    ctx.current = { pack, format, language: locale.tag, script: locale.script, rtl, zoom, density: scale, fontScale,
      column: columnWidth(width), safe: { top, bottom }, height, shader, shaderPack };
  }, [height, shader, shaderPack, pack, format, locale, rtl, zoom, scale, fontScale, width, top, bottom]);
  // Text measured in another language or text scale is not reused.
  useEffect(() => cache.current.clear(), [locale.tag, fontScale, scale]);

  useEffect(() => {
    const m: Measurer = {
      context: () => ctx.current,
      measure(probes) {
        if (!probes.length) return Promise.resolve([]);
        return new Promise(resolve => {
          const sizes = probes.map(p => cache.current.get(cacheKey(p, ctx.current.language)));
          const left = sizes.filter(s => !s).length;
          if (!left) { resolve(sizes as Size[]); return; }
          setBatches(old => [...old, { id: nextBatch++, probes, sizes, left, resolve }]);
        });
      },
    };
    setMeasurer(m);
    return () => setMeasurer(null);
  }, []);

  const measured = (batch: Batch, i: number, size: Size) => {
    if (batch.sizes[i]) return;
    batch.sizes[i] = size;
    cache.current.set(cacheKey(batch.probes[i], ctx.current.language), size);
    if (--batch.left) return;
    setBatches(old => old.filter(b => b !== batch));
    batch.resolve(batch.sizes as Size[]);
  };

  return (
    <View pointerEvents="none" aria-hidden importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', left: -100000, top: 0, width: 100000, opacity: 0 }}>
      {batches.flatMap(batch => batch.probes.map((probe, i) => batch.sizes[i] ? null : (
        <MeasureLabel key={`${batch.id}:${i}`} label={probe.label} maxWidth={probe.maxWidth} fontScale={probe.fontScale}
          onLayout={e => measured(batch, i, { width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })} />
      )))}
    </View>
  );
}
