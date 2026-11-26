import { contrast, MIN_CONTRAST } from './colour.ts';
import type { RGB } from './types.ts';

export type ContentSource = 'official' | 'authored' | 'pack';
export interface Exposure {
  hour: number;
  light: number;
  ratio: number;
}
export interface ContrastFinding {
  node: string;
  exposure: 'brightest' | 'darkest';
  severity: 'error' | 'warning' | 'advice';
  hour: number;
  ratio: number;
  minimum: number;
}

export function worstFrameContrast(backgrounds: Iterable<RGB>, inks: RGB[]) {
  let worst = 21;
  for (const background of backgrounds) {
    worst = Math.min(worst, Math.max(...inks.map(ink => contrast(ink, background))));
  }
  return worst;
}

export function contrastFindings(node: string, large: boolean, source: ContentSource, samples: Exposure[]) {
  const findings: ContrastFinding[] = [];
  if (!samples.length) return findings;
  const minimum = large ? MIN_CONTRAST.large : MIN_CONTRAST.small;
  for (const exposure of ['brightest', 'darkest'] as const) {
    const extreme = (exposure === 'brightest' ? Math.max : Math.min)(...samples.map(s => s.light));
    const worst = samples.filter(s => s.light === extreme).reduce((a, b) => a.ratio <= b.ratio ? a : b);
    if (worst.ratio < minimum) findings.push({
      node, exposure, hour: worst.hour, ratio: worst.ratio, minimum,
      severity: exposure === 'darkest' ? 'advice' : source === 'authored' ? 'warning' : 'error',
    });
  }
  return findings;
}
