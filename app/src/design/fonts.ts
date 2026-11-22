/**
 * Bundled fonts for the latin script (docs/ui/design_visual_system.md §4.1).
 * Other scripts use the system font and need nothing loaded.
 */
import { Fredoka_500Medium, Fredoka_600SemiBold } from '@expo-google-fonts/fredoka';
import {
  Nunito_400Regular,
  Nunito_500Medium,
  Nunito_600SemiBold,
  Nunito_700Bold,
  Nunito_800ExtraBold,
} from '@expo-google-fonts/nunito';
import { useFonts } from 'expo-font';
import type { TextStyle } from 'react-native';

import { fonts, systemDisplayWeight, type Script, type TextRoleSpec } from './tokens';

const FONT_FILES = {
  [fonts.display.weights[500]]: Fredoka_500Medium,
  [fonts.display.weights[600]]: Fredoka_600SemiBold,
  [fonts.body.weights[400]]: Nunito_400Regular,
  [fonts.body.weights[500]]: Nunito_500Medium,
  [fonts.body.weights[600]]: Nunito_600SemiBold,
  [fonts.body.weights[700]]: Nunito_700Bold,
  [fonts.body.weights[800]]: Nunito_800ExtraBold,
};

/** Loads the bundled fonts. Returns true once loaded or failed (the system font is the fallback). */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts(FONT_FILES);
  return loaded || error != null;
}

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
