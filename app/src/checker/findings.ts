/** What the checker found, and how she reads it (docs/design_her_view.md §4.4, §4.5). */
import type { PatchFailure } from '../blocks/overlay';
import type { IssueCode } from '../music/abc';
import type { VariantName } from '../view/trialRender';

export type FindingCode =
  | PatchFailure | 'stale' | 'pinned'
  | 'unknown-block' | 'unknown-type' | 'unknown-prop' | 'unknown-name' | 'unknown-event' | 'bad-order' | 'bad-value' | 'bad-sheet' | 'grain' | 'variant-missing'
  | 'depth' | 'data-steps' | 'pairing' | 'one-me' | 'icon-colours' | IssueCode | 'unknown-score'
  | 'skin-fit' | 'text-overflow' | 'tap-size' | 'control-covered' | 'me-covered' | 'under-chrome' | 'containment' | 'text-covered'
  | 'contrast' | 'canvas-width'
  | 'code-failed' | 'control-failed' | 'unknown-page' | 'unreached' | 'untried'
  | 'render-failed' | 'render-problem' | 'unverified' | 'timeout';

export interface Finding {
  layer: 1 | 2 | 3;
  code: FindingCode;
  severity: 'error' | 'warning';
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
  return `${f.severity === 'error' ? '✗' : '⚠'} [${f.layer}] ${head ? head.trim() + ': ' : ''}${f.message}${f.fix ? ' ' + f.fix : ''}`;
}

/** Errors first, then warnings, at most 20 lines, the rest counted. */
export function findingLines(errors: Finding[], warnings: Finding[]): string[] {
  const all = [...errors, ...warnings].map(findingLine);
  return all.length <= FINDING_LINES ? all : [...all.slice(0, FINDING_LINES), `… ${all.length - FINDING_LINES} more`];
}
