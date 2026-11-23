/**
 * Formats value segments in the current language and region
 * (docs/ui/design_renderer.md §4.2, §5.1; design_i18n invariant 3). A language
 * change re-renders text without asking the logic layer.
 */
import { useCallback } from 'react';

import { useFormat, useT, type Formatters, type Translate } from '../i18n';
import type { Segment } from '../protocol/index.ts';

export type SegmentFormatter = (value: Segment[] | string | null | undefined) => string;

function formatSegment(s: Segment, t: Translate, fmt: Formatters): string {
  if (typeof s === 'string') return s;
  switch (s.kind) {
    case 'number':
      return fmt.formatNumber(s.value);
    case 'date':
      return fmt.formatDate(new Date(s.value), s.style);
    case 'list':
      return fmt.formatList(s.items.map((item) => item.map((x) => formatSegment(x, t, fmt)).join('')));
    case 't': {
      const vars: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(s.vars ?? {})) {
        // Plural selection needs the raw number.
        vars[k] = k === 'count' && typeof v === 'object' && v.kind === 'number' ? v.value : formatSegment(v, t, fmt);
      }
      return t(s.key, vars);
    }
  }
  return '';
}

export function useSegments(): SegmentFormatter {
  const t = useT();
  const fmt = useFormat();
  return useCallback(
    (value) => (value == null ? '' : typeof value === 'string' ? value : value.map((s) => formatSegment(s, t, fmt)).join('')),
    [t, fmt],
  );
}
