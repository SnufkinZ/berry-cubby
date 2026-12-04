/**
 * The offscreen measure host's interface (docs/design_her_view.md §4.2). The
 * host is a hidden view mounted once at the app root; it measures labels
 * with the renderer's own text component and reports the screen's label
 * settings, so a trial render sets text exactly as a page on screen does.
 */
import type { ShaderPack, StylePack } from '../blocks/types';
import type { SegmentFormatter } from '../render/segments';
import type { Label } from '../render/blocks/pageText';

export interface LabelContext {
  pack: StylePack;
  format: SegmentFormatter;
  /** BCP 47 tag of the app language. */
  language: string;
  script: string;
  rtl: boolean;
  zoom: number;
  /** This device's pixel ratio and system text scale. */
  density: number;
  fontScale: number;
  /** The content column on screen, in points. */
  column: number;
  /** The safe areas, in points: the shell's chrome covers them and more. */
  safe: { top: number; bottom: number };
  /** The window's height in points, and the page's light settings, for her picture. */
  height?: number;
  shader?: boolean;
  shaderPack?: ShaderPack;
}

export interface LabelProbe {
  label: Label;
  /** The widest the label may be, in points. */
  maxWidth: number;
  /** Set when the text scale is not the system's. */
  fontScale?: number;
}

export interface Measurer {
  context(): LabelContext;
  /** Measures every probe in one batch; sizes are in points, in probe order. */
  measure(probes: readonly LabelProbe[]): Promise<{ width: number; height: number }[]>;
}

export class MeasureUnavailable extends Error {
  constructor() {
    super('The measure host is not mounted');
  }
}

let current: Measurer | null = null;
const waiting = new Set<() => void>();

export function setMeasurer(m: Measurer | null) {
  current = m;
  if (m) {
    for (const wake of [...waiting]) wake();
    waiting.clear();
  }
}

/** The mounted host, waiting up to `ms` for one (the app may be starting or in the background). */
export function measurer(ms = 0): Promise<Measurer> {
  if (current) return Promise.resolve(current);
  if (ms <= 0) return Promise.reject(new MeasureUnavailable());
  return new Promise((resolve, reject) => {
    const wake = () => {
      clearTimeout(timer);
      resolve(current!);
    };
    const timer = setTimeout(() => {
      waiting.delete(wake);
      reject(new MeasureUnavailable());
    }, ms);
    waiting.add(wake);
  });
}
