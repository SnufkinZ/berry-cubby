/**
 * Pseudo-locale for layout testing (docs/ui/design_i18n.md §7): accented
 * letters and ~40% longer text, interpolated values left intact.
 */
const ACCENTS: Record<string, string> = {
  a: 'á', e: 'é', i: 'í', o: 'ö', u: 'ü', c: 'ç', n: 'ñ', y: 'ý',
  A: 'Å', E: 'É', I: 'Î', O: 'Ö', U: 'Û', C: 'Ç', N: 'Ñ', Y: 'Ý',
};

export function pseudoLocalize(text: string): string {
  const accented = text.replace(/[aeiouycnAEIOUYCN]/g, (ch) => ACCENTS[ch] ?? ch);
  const pad = '~'.repeat(Math.ceil(text.length * 0.4));
  return `⟦${accented}${pad}⟧`;
}
