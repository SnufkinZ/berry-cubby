/** What the checker found, and how she reads it (docs/design_her_view.md §4.4, §4.5). */
import type { PatchFailure } from '../blocks/overlay';
import type { IssueCode } from '../music/abc';
import type { VariantName } from '../view/trialRender';

export type FindingCode =
  | PatchFailure | 'stale' | 'pinned'
  | 'unknown-block' | 'unknown-type' | 'unknown-prop' | 'unknown-name' | 'unknown-event' | 'bad-order' | 'bad-value' | 'bad-sheet' | 'grain' | 'variant-missing'
  | 'depth' | 'data-steps' | 'pairing' | 'one-me' | 'icon-colours' | IssueCode | 'unknown-score'
  | 'skin-fit' | 'text-overflow' | 'tap-size' | 'control-covered' | 'me-covered' | 'under-chrome' | 'containment' | 'text-covered'
  | 'contrast' | 'canvas-width' | 'light-range'
  | 'code-failed' | 'control-failed' | 'unknown-page' | 'unreached' | 'untried'
  | 'render-failed' | 'render-problem' | 'unverified' | 'timeout';

export interface Finding {
  layer: 1 | 2 | 3;
  code: FindingCode;
  /** Advice never blocks and never counts as a warning: it says how a page could read better. */
  severity: 'error' | 'warning' | 'advice';
  page?: string;
  node?: string;
  art?: string;
  /** A score, by name, and a line of its text (design_music §7). */
  score?: string;
  line?: number;
  /** A block cell, in page or sheet coordinates. */
  at?: { x: number; y: number };
  variant?: VariantName;
  message: string;
  fix?: string;
}

export const FINDING_LINES = 20;
/** Advice comes after the errors and warnings, in lines of its own. */
export const ADVICE_LINES = 5;

/** The same finding in both variants is one finding that names no variant. */
export function mergeVariants(findings: Finding[]): Finding[] {
  const key = (f: Finding) => JSON.stringify([f.code, f.page, f.node, f.art, f.score, f.line]);
  const variants = new Map<string, Set<string>>();
  for (const f of findings) if (f.variant) variants.set(key(f), (variants.get(key(f)) ?? new Set()).add(f.variant));
  const seen = new Set<string>();
  const out: Finding[] = [];
  for (const f of findings) {
    const both = (variants.get(key(f))?.size ?? 0) > 1;
    if (both) {
      if (seen.has(key(f))) continue;
      seen.add(key(f));
      const { variant, ...rest } = f;
      out.push(rest);
    } else out.push(f);
  }
  return out;
}

export function findingLine(f: Finding): string {
  const subject = [f.node, f.art && `art "${f.art}"`, f.score && `score "${f.score}"${f.line ? ` line ${f.line}` : ''}`].filter(Boolean).join(' ');
  const at = f.at ? ` at ${f.at.x},${f.at.y}` : '';
  const head = subject + (f.variant ? ` (${f.variant})` : '') + at;
  const mark = f.severity === 'error' ? '✗' : f.severity === 'warning' ? '⚠' : '·';
  return `${mark} [${f.layer}] ${head ? head.trim() + ': ' : ''}${f.message}${f.fix ? ' ' + f.fix : ''}`;
}

const capped = (lines: string[], cap: number, more: string) =>
  lines.length <= cap ? lines : [...lines.slice(0, cap), `… ${lines.length - cap} more${more}`];

/** Errors first, then warnings, at most 20 lines, the rest counted; then advice, at most 5 lines more. */
export function findingLines(errors: Finding[], warnings: Finding[], advice: Finding[] = []): string[] {
  return [
    ...capped([...errors, ...warnings].map(findingLine), FINDING_LINES, ''),
    ...capped(advice.map(findingLine), ADVICE_LINES, ' advice'),
  ];
}
