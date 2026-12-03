import { WARM_CABIN } from '../../blocks/packs/warmCabin';
import type { Segment } from '../../protocol';
import type { LabelContext, LabelProbe, Measurer } from '../measure';

/** Deterministic text metrics: 0.5em per character, 1.25em lines, wrapped at the width. */
export function fakeMeasurer(column = 390): Measurer & { batches: number } {
  const ctx: LabelContext = {
    pack: WARM_CABIN, language: 'en-US', script: 'Latn', rtl: false, zoom: 1, density: 2, fontScale: 1, column, safe: { top: 0, bottom: 0 },
    format: v => (v == null ? '' : typeof v === 'string' ? v : v.map((s: Segment) => (typeof s === 'string' ? s
      : s.kind === 't' ? s.key : s.kind === 'number' ? String(s.value) : '?')).join('')),
  };
  const m = {
    batches: 0,
    context: () => ctx,
    async measure(probes: readonly LabelProbe[]) {
      m.batches++;
      return probes.map(({ label, maxWidth, fontScale }) => {
        const size = (label.size ?? 16) * (fontScale ?? 1);
        const full = Math.max(1, label.text.length) * size * 0.5;
        const lines = Math.max(1, Math.ceil(full / maxWidth));
        return { width: Math.min(full, maxWidth), height: Math.min(lines, label.maxLines ?? lines) * size * 1.25 };
      });
    },
  };
  return m;
}
