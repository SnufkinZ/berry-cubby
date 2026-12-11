/**
 * The checker (docs/design_her_view.md §4.4): every structural patch, hers
 * and the user's, passes it before it is committed. Layers run in order and
 * stop at the first one with errors.
 */
import { applyOverlay, type StructuralPatch } from '../blocks/overlay';
import type { StylePack } from '../blocks/types';
import { compare } from '../history/compare';
import { EMPTY_ROOM } from '../history/emptyRoom';
import { canonical } from '../history/objects';
import type { Actor, Provenance, RoomDocument, Size } from '../history/types';
import type { RoomTypes } from '../protocol/persistence';
import type { Params } from '../protocol';
import type { Expr, TreeNode } from '../template/ast';
import { TrialFailed, type Render, type VariantName } from '../view/trialRender';
import { classify } from './classify';
import { mergeVariants, type Finding } from './findings';
import { checkIcon, checkScores, checkVocabulary } from './layer2';
import { checkLayout, litFindings, type LitContrast } from './layer3';

export const CHECK_TIMEOUT_MS = 5000;
/** A new script may change how any page looks. */
export const SCRIPT_CHECK_TIMEOUT_MS = 15_000;
const VARIANTS: readonly VariantName[] = ['current', 'narrow'];

export interface CheckRequest {
  room: string;
  base: number;
  patch: StructuralPatch;
  actor: Actor;
  herRoom: boolean;
  /** The params of the page instance being edited; other pages are checked without params. */
  instance?: { page: string; params: Params };
  /** A room she builds (design_agent §4.5): checked on the empty room, base 0, always major. */
  create?: { title: string };
}

export interface CheckResult {
  ok: boolean;
  errors: Finding[];
  warnings: Finding[];
  /** How the pages could read better; never blocks (findings §4.5). */
  advice: Finding[];
  size: Size;
  sizeReasons: string[];
  checked: VariantName[];
  document?: RoomDocument;
}

export interface CheckerSources {
  head(room: string): { version: number; document: RoomDocument };
  pins(room: string): string[];
  provenance(room: string, node: string): Provenance;
  pack(): Promise<StylePack>;
  render(r: { room: string; page: string; params: Params; document: RoomDocument; variant: VariantName }): Promise<Render>;
  /** Runs changed code before it is committed; without it, code is only drawn. */
  tryCode?(r: { room: string; before: RoomDocument; document: RoomDocument; params(page: string): Params; pending?: RoomTypes }): Promise<{ findings: Finding[]; params: Record<string, Params> }>;
  timeoutMs?: number;
  /**
   * Text under the room's light at its brightest and darkest (block world §7.1),
   * or none where the light cannot be computed now. Runs on the current variant.
   */
  lit?(render: Render): Promise<LitContrast[]>;
}

/** The pages whose tree changed, or that may show an art that did. */
export function touchedPages(before: RoomDocument, after: RoomDocument): string[] {
  if (before.script !== after.script) return after.pages.map(p => p.name);
  const { arts, scores } = compare(before, after).differences;
  const changed = new Set([...arts.added, ...arts.removed, ...arts.changed]);
  const scored = new Set(scores ? [...scores.added, ...scores.removed, ...scores.changed] : []);
  const old = new Map(before.pages.map(p => [p.name, canonical(p.tree)]));
  const bound = (e?: Expr) => e !== undefined;
  const shows = (n: TreeNode): boolean => [n.props?.art, n.props?.skin].some(v => typeof v === 'string' && changed.has(v)) ||
    (changed.size > 0 && (bound(n.bind?.art) || bound(n.bind?.skin))) ||
    (n.type === 'music' && ((typeof n.props?.score === 'string' && scored.has(n.props.score)) || (scored.size > 0 && bound(n.bind?.score)))) ||
    !!n.children?.some(shows);
  return after.pages.filter(p => old.get(p.name) !== canonical(p.tree) || shows(p.tree)).map(p => p.name);
}

export function createChecker(src: CheckerSources) {
  async function layout(r: CheckRequest, before: RoomDocument, document: RoomDocument, opened: Record<string, Params>): Promise<Finding[]> {
    const findings: Finding[] = [];
    for (const page of touchedPages(before, document))
      for (const variant of VARIANTS) {
        const params = Object.hasOwn(opened, page) ? opened[page] : r.instance?.page === page ? r.instance.params : {};
        let rendered: Render;
        try {
          rendered = await src.render({ room: r.room, page, params, document, variant });
          findings.push(...checkLayout(rendered, variant, page));
        } catch (e) {
          const failed = e instanceof TrialFailed ? e : new TrialFailed('render-failed', e instanceof Error ? e.message : 'The page could not be rendered');
          return [...findings, { layer: 3, code: failed.code, severity: 'error', page, variant, message: failed.message + '.',
            ...(failed.code === 'unverified' && { fix: 'Nothing was changed; try again.' }) }];
        }
        if (variant !== 'current' || !src.lit) continue;
        const named = new Set(findings.filter(f => f.code === 'contrast' && f.page === page && f.variant === variant && f.node).map(f => f.node!));
        // The light only advises and warns: if it cannot be computed, the check goes on without it.
        const lit = await src.lit(rendered).catch(() => []);
        findings.push(...litFindings(lit, variant, page, named));
      }
    return findings;
  }

  return {
    async check(r: CheckRequest): Promise<CheckResult> {
      const refuse = (findings: Finding[], checked: VariantName[] = [], document?: RoomDocument): CheckResult => ({
        ok: false, errors: findings.filter(f => f.severity === 'error'), warnings: findings.filter(f => f.severity === 'warning'),
        advice: findings.filter(f => f.severity === 'advice'), size: 'small', sizeReasons: [], checked, ...(document && { document }),
      });
      const head = r.create ? { version: 0, document: { ...EMPTY_ROOM, title: r.create.title } } : src.head(r.room);
      if (head.version !== r.base)
        return refuse([{ layer: 1, code: 'stale', severity: 'error', message: `the room is at version ${head.version}, not ${r.base}.`, fix: 'View it again.' }]);
      const { tree: document, results: [applied] } = applyOverlay(head.document, [r.patch]);
      if (!applied.ok) {
        const op = r.patch.ops[applied.op];
        return refuse([{ layer: 1, code: applied.reason, severity: 'error', ...('node' in op && typeof op.node === 'string' && { node: op.node }),
          message: `operation ${applied.op + 1} (${op.op}) failed: ${applied.reason}${applied.detail ? `: ${applied.detail}` : ''}.` }]);
      }
      if (r.actor === 'her' && !r.create) {
        const { touches } = compare(head.document, document);
        const pinned = src.pins(r.room).filter(touches);
        if (pinned.length)
          return refuse(pinned.map((node): Finding => ({ layer: 1, code: 'pinned', severity: 'error', node, message: 'the user pinned it.', fix: 'Leave it as it is, or ask the user.' })));
      }
      const { size, reasons } = r.create ? { size: 'major' as Size, reasons: ['a new room'] }
        : r.actor === 'user' ? { size: 'small' as Size, reasons: [] }
        : classify({ before: head.document, after: document, herRoom: r.herRoom, provenance: node => src.provenance(r.room, node) });

      let timer: ReturnType<typeof setTimeout> | undefined;
      const expired = new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), src.timeoutMs ?? (head.document.script === document.script ? CHECK_TIMEOUT_MS : SCRIPT_CHECK_TIMEOUT_MS)); });
      const run = async (): Promise<CheckResult> => {
        let pack: StylePack;
        try {
          pack = await src.pack();
        } catch {
          return refuse([{ layer: 3, code: 'unverified', severity: 'error', message: 'the page cannot be measured now.', fix: 'Nothing was changed; try again.' }], [], document);
        }
        const vocabulary = [...checkVocabulary(document, pack), ...checkIcon(head.document, document), ...checkScores(head.document, document)];
        if (vocabulary.some(f => f.severity === 'error')) return { ...refuse(vocabulary, [], document), size, sizeReasons: reasons };
        // A structure change is tried with the room's code too, over the structure it would make (data layer §4.1.1).
        const pending = Object.fromEntries(r.patch.ops.flatMap(op => (op.op === 'type.put' && op.change ? [[op.name, op.type]] : [])));
        const structure = r.patch.ops.some(op => (op.op === 'type.put' && op.change) || (op.op === 'type.drop' && op.remove));
        const pages = r.patch.ops.some(op => op.op.startsWith('page.'));
        const trial = head.document.script !== document.script || structure || pages || r.create
          ? await src.tryCode?.({ room: r.room, before: head.document, document, params: page => (r.instance?.page === page ? r.instance.params : {}),
            ...(Object.keys(pending).length && { pending }) }) : undefined;
        const tried = trial?.findings ?? [];
        if (tried.some(f => f.severity === 'error')) return { ...refuse([...vocabulary, ...tried], [], document), size, sizeReasons: reasons };
        const rendered = document.blocks ? await layout(r, head.document, document, trial?.params ?? {}) : [];
        const findings = [...vocabulary, ...tried, ...mergeVariants(rendered)];
        const errors = findings.filter(f => f.severity === 'error');
        return { ok: !errors.length, errors, warnings: findings.filter(f => f.severity === 'warning'),
          advice: findings.filter(f => f.severity === 'advice'), size, sizeReasons: reasons,
          checked: document.blocks ? [...VARIANTS] : [], document };
      };
      try {
        const result = await Promise.race([run(), expired]);
        return result === 'timeout'
          ? refuse([{ layer: 3, code: 'timeout', severity: 'error', message: 'the check took too long.', fix: 'Nothing was changed; try again.' }], [], document)
          : result;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
export type Checker = ReturnType<typeof createChecker>;
