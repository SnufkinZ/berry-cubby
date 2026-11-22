/**
 * Font choice per text role and script (docs/ui/design_visual_system.md §4.1).
 * Kept apart from fonts.ts so it has no dependency on font loading.
 */
import type { TextStyle } from 'react-native';

import { fonts, systemDisplayWeight, type Script, type TextRoleSpec } from './tokens';

/** fontFamily / fontWeight for a text role in a script. */
export function fontFor(spec: TextRoleSpec, script: Script): TextStyle {
  if (script === 'latin') {
    const family = (fonts[spec.font].weights as Record<number, string>)[spec.weight];
    // Each bundled weight is its own family, so the weight is not set again.
    if (family) return { fontFamily: family };
  }
  const weight = spec.font === 'display' ? systemDisplayWeight : spec.weight;
  return { fontWeight: String(weight) as TextStyle['fontWeight'] };
}
