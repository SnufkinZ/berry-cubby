/** Layer 2: vocabulary and art (docs/design_her_view.md §4.4). No layout is needed. */
import { BLOCK_TYPES, blockType, resolveRef } from '../blocks/catalog';
import { lightFromProps, outOfRange } from '../blocks/lightSpec';
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import { parse } from '../blocks/colour';
import { allowedText } from '../blocks/gate';
import type { Art, RGB, Sheet, StylePack } from '../blocks/types';
import type { RoomDocument } from '../history/types';
import { BLOCK_VOCABULARY, checkValue, VOCABULARY } from '../render/vocabulary';
import { EVENT_VALUE, HELPERS, PAGE_PARAMS, type Expr, type Handler, type TreeNode } from '../template/ast';
import { namesIn } from '../template/names';
import { CHROME, SKY } from '../template/skyBindings';
import type { Finding } from './findings';
import { parseScore } from '../music/abc';
import { scoreIssues } from '../music/checks';

export const DEPTH_CAP = 16;
const MAX_STEPS = 12;
const MIN_STEP_BLOCKS = 12;
/** Props every node may carry besides its type's own. */
const COMMON_PROPS = new Set(['hidden', 'prefer-not-to-move']);

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}

function hueDistance(a: RGB, b: RGB): number {
  const [x, y] = [parse(a), parse(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** The three nearest official blocks by hue where the colour's name is known, then by name. Deterministic. */
export function nearestBlocks(pack: StylePack, ref: string): string[] {
  const [typeId, colour = ''] = ref.split(':');
  const type = blockType(typeId);
  if (type) {
    const named = BLOCK_TYPES.find(t => t.colours.includes(colour));
    const wanted = named && pack.materials[named.id]?.colours[colour]?.base;
    return type.colours
      .map((c, i) => {
        const base = pack.materials[type.id]?.colours[c]?.base;
        return { c, i, d: wanted && base ? hueDistance(wanted, base) : editDistance(colour, c) };
      })
      .sort((a, b) => a.d - b.d || a.i - b.i).slice(0, 3).map(x => `${type.id}:${x.c}`);
  }
  return BLOCK_TYPES
    .map((t, i) => ({ t, i, d: editDistance(typeId, t.id) }))
    .sort((a, b) => a.d - b.d || a.i - b.i).slice(0, 3)
    .map(({ t }) => `${t.id}:${t.colours.includes(colour) ? colour : t.colours[0]}`);
}

function sheetsOf(art: Art): { where: string; sheet: Sheet }[] {
  const out: { where: string; sheet: Sheet }[] = [];
  const add = (where: string, sheets?: Sheet[]) => sheets?.forEach((sheet, i) => out.push({ where: `${where}sheet ${i + 1}`, sheet }));
  add('', art.base);
  art.steps?.sheets.forEach((s, i) => add(`step ${art.steps!.at[i]} `, s));
  for (const [state, v] of Object.entries(art.states ?? {})) add(`${state} `, v?.sheets);
  art.frames?.sheets.forEach((s, i) => add(`frame ${i + 1} `, s));
  return out;
}

function wellFormed(s: Sheet): boolean {
  return Number.isSafeInteger(s.w) && Number.isSafeInteger(s.h) && s.w > 0 && s.h > 0 && Array.isArray(s.rows) &&
    s.rows.length === s.h && s.rows.every(r => typeof r === 'string' && r.length === s.w) && !!s.legend;
}

function filled(sheets: Sheet[]): Set<string> {
  const cells = new Set<string>();
  for (const s of sheets) s.rows.forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== '.') cells.add(`${x},${y}:${s.legend[ch]}`); }));
  return cells;
}

export function checkArt(name: string, art: Art, pack: StylePack, out: Finding[]) {
  const add = (code: Finding['code'], message: string, fix?: string, severity: Finding['severity'] = 'error') =>
    out.push({ layer: 2, code, severity, art: name, message, ...(fix && { fix }) });
  if (art.grain !== 'block') add('grain', `its grain is "${art.grain}".`, 'Use grain "block".');
  let shapes = true;
  for (const { where, sheet } of sheetsOf(art)) {
    if (!wellFormed(sheet)) {
      shapes = false;
      add('bad-sheet', `${where} is not a ${sheet.w}×${sheet.h} rectangle.`, `Give it ${sheet.h} rows of ${sheet.w} characters.`);
      continue;
    }
    for (const [y, row] of sheet.rows.entries())
      for (const ch of new Set(row)) {
        if (ch === '.') continue;
        const ref = sheet.legend[ch];
        if (ref === undefined) add('bad-sheet', `${where} row ${y + 1}: "${ch}" is not in the legend.`, `Add "${ch}" to the legend or use ".".`);
      }
    for (const [ch, ref] of Object.entries(sheet.legend)) {
      if (resolveRef(ref)) continue;
      const row = sheet.rows.findIndex(r => r.includes(ch));
      if (row < 0) continue;
      const [type, colour] = ref.split(':');
      const what = blockType(type) ? `${type} has no colour "${colour}".` : `"${type}" is not a block.`;
      add('unknown-block', `${where} row ${row + 1}: ${what}`, `Nearest: ${nearestBlocks(pack, ref).join(', ')}.`);
    }
  }
  const at = art.steps?.at ?? [];
  if (art.steps && (at.length !== art.steps.sheets.length || at.some((v, i) => i > 0 && v <= at[i - 1])))
    add('variant-missing', 'its steps and their sheets do not match, or the steps do not rise.', 'Give each rising step its own sheets.');
  if (at.length > MAX_STEPS) add('bad-sheet', `it has ${at.length} steps.`, `Use at most ${MAX_STEPS}.`);
  if (!art.base.length && !(art.steps?.sheets[0]?.length)) add('variant-missing', 'it has no base sheet.', 'Add a base sheet.');
  art.steps?.sheets.forEach((s, i) => { if (!s.length) add('variant-missing', `step ${at[i]} has no sheets.`, 'Draw that step.'); });
  art.frames?.sheets.forEach((s, i) => { if (!s.length) add('variant-missing', `frame ${i + 1} has no sheets.`, 'Draw that frame.'); });
  for (const [state, v] of Object.entries(art.states ?? {}))
    if (v?.replace && !v.sheets?.length) add('variant-missing', `state ${state} replaces the art with nothing.`, 'Draw that state.');
  if (!shapes) return;
  const stacks = [art.base, ...(art.steps?.sheets ?? []), ...(art.frames?.sheets ?? [])];
  for (const stack of stacks) {
    const depth = new Map<string, number>();
    for (const s of stack) s.rows.forEach((row, y) => [...row].forEach((ch, x) => {
      if (ch !== '.') depth.set(`${x},${y}`, (depth.get(`${x},${y}`) ?? 0) + 1);
    }));
    const worst = Math.max(0, ...depth.values());
    if (worst > DEPTH_CAP) add('depth', `${worst} sheets cover one cell.`, `Use at most ${DEPTH_CAP}.`);
  }
  for (let i = 1; i < (art.steps?.sheets.length ?? 0); i++) {
    const [a, b] = [filled(art.steps!.sheets[i - 1]), filled(art.steps!.sheets[i])];
    const cells = new Set([...[...a].filter(c => !b.has(c)), ...[...b].filter(c => !a.has(c))].map(c => c.slice(0, c.indexOf(':'))));
    if (cells.size < MIN_STEP_BLOCKS)
      add('data-steps', `steps ${at[i - 1]} and ${at[i]} differ by ${cells.size} blocks.`, `Change at least ${MIN_STEP_BLOCKS}.`, 'warning');
  }
}

/** The blocks text inside a skin sits on: a nine's centre, otherwise the whole sheet. */
function facesOf(art: Art): string[] {
  const top = art.base[art.base.length - 1];
  if (!top || !wellFormed(top)) return [];
  const st = top.stretch;
  const rows = st?.kind === 'nine' ? top.rows.slice(st.top, top.h - st.bottom).map(r => r.slice(st.left, top.w - st.right)) : top.rows;
  return [...new Set(rows.join(''))].filter(ch => ch !== '.' && top.legend[ch]).map(ch => top.legend[ch]);
}

/** The names a room's script gives its pages: the compiler writes them in the script's last line. */
export function scriptNames(script: string): string[] {
  const last = script.slice(script.lastIndexOf('\n') + 1);
  return /^return \{(.*)\};$/.exec(last)?.[1].split(',').map(s => s.trim()).filter(Boolean) ?? [];
}

/** Every name a node's expressions use exists: in the script, the page or a v-for around it (block world §7.1). */
function checkNames(tree: TreeNode, script: string[], add: (n: TreeNode, code: Finding['code'], message: string, fix?: string) => void) {
  (function walk(n: TreeNode, outer: ReadonlySet<string>) {
    const missing = new Set<string>();
    const reads = (e: Expr | undefined, scope: ReadonlySet<string>, event = false) => {
      if (!e) return;
      for (const name of namesIn(e)) if (!scope.has(name) && !(event && name === EVENT_VALUE)) missing.add(name);
    };
    reads(n.for?.in, outer);
    const inner = n.for ? new Set([...outer, n.for.each, ...(n.for.index ? [n.for.index] : [])]) : outer;
    reads(n.for?.key, inner);
    for (const e of [n.if, n.elseIf, n.model, ...Object.values(n.bind ?? {})]) reads(e, inner);
    for (const t of n.text ?? []) if (typeof t !== 'string') reads(t.e, inner);
    const steady = new Set([...inner].filter(name => name !== SKY && name !== CHROME));
    for (const h of Object.values(n.on ?? {}) as Handler[]) {
      if (!script.includes(h.f)) missing.add(h.f);
      h.args?.forEach(e => reads(e, steady, true));
    }
    if (missing.size) add(n, 'unknown-name', `this room has no ${[...missing].map(m => `"${m}"`).join(', ')} here.`, `Available: ${[...inner].join(', ')}.`);
    const kids = n.children ?? [];
    kids.forEach((c, i) => {
      const before = kids[i - 1];
      if ((c.elseIf || c.else) && !before?.if && !before?.elseIf) add(c, 'bad-order', 'else and elseIf must follow a sibling with if or elseIf.');
      walk(c, inner);
    });
  })(tree, new Set([...script, ...HELPERS, PAGE_PARAMS, SKY, CHROME]));
}

/** Whether every name the pages use exists. */
export function namesHold(document: RoomDocument): boolean {
  let hold = true;
  for (const { tree } of document.pages) checkNames(tree, scriptNames(document.script), (_, code) => { if (code === 'unknown-name') hold = false; });
  return hold;
}

/**
 * The room's icon uses one block, as the official dock icons are one ink
 * (navigation §4.2): a warning, only when the change sets the icon or its art.
 */
export function checkIcon(before: RoomDocument, after: RoomDocument): Finding[] {
  const name = after.icon;
  const art = name ? after.arts[name] : undefined;
  if (!name || !art) return [];
  if (before.icon === name && JSON.stringify(before.arts[name]) === JSON.stringify(art)) return [];
  const used = new Set<string>();
  for (const { sheet } of sheetsOf(art))
    if (wellFormed(sheet)) for (const row of sheet.rows) for (const ch of row) if (ch !== '.' && sheet.legend[ch]) used.add(sheet.legend[ch]);
  if (used.size < 2) return [];
  return [{ layer: 2, code: 'icon-colours', severity: 'warning', art: name,
    message: `the room's icon uses ${used.size} blocks: ${[...used].join(', ')}. The official dock icons are one ink.`,
    fix: 'Draw it with one block to match them, or keep it so.' }];
}

/** Every score the change puts, read and checked (design_music §7). */
export function checkScores(before: RoomDocument, after: RoomDocument): Finding[] {
  const out: Finding[] = [];
  for (const [name, text] of Object.entries(after.scores ?? {})) {
    if (before.scores?.[name] === text) continue;
    for (const i of scoreIssues(parseScore(text, name)))
      out.push({ layer: 2, code: i.code, severity: i.level, score: name, ...(i.line && { line: i.line }), message: i.text, ...(i.fix && { fix: i.fix }) });
  }
  return out;
}

export function checkVocabulary(document: RoomDocument, pack: StylePack): Finding[] {
  const out: Finding[] = [];
  for (const [name, art] of Object.entries(document.arts)) checkArt(name, art, pack, out);
  const vocabulary = document.blocks ? BLOCK_VOCABULARY : VOCABULARY;
  const script = scriptNames(document.script);
  for (const { name: page, tree } of document.pages) {
    checkNames(tree, script, (n, code, message, fix) => out.push({ layer: 2, code, severity: 'error', page, node: n.id, message, ...(fix && { fix }) }));
    const mes: string[] = [];
    (function walk(n: TreeNode, skin: Art | undefined) {
      const add = (code: Finding['code'], message: string, fix?: string, severity: Finding['severity'] = 'error') =>
        out.push({ layer: 2, code, severity, page, node: n.id, message, ...(fix && { fix }) });
      const spec = vocabulary[n.type];
      if (n.type === 'me') mes.push(n.id);
      if (n.type === 'music' && typeof n.props?.score === 'string' && !Object.hasOwn(document.scores ?? {}, n.props.score))
        add('unknown-score', `music names score "${n.props.score}", which this room does not have.`, `Scores: ${Object.keys(document.scores ?? {}).join(', ') || 'none'}.`);
      if (!spec) add('unknown-type', `"${n.type}" is not a component.`, `Available: ${Object.keys(vocabulary).join(', ')}.`);
      else {
        const specOf = (key: string) => spec.props[key === 'artValue' ? 'art-value' : key];
        for (const key of [...Object.keys(n.props ?? {}), ...Object.keys(n.bind ?? {})])
          if (!COMMON_PROPS.has(key) && !specOf(key))
            add('unknown-prop', `${n.type} has no prop "${key}".`, `Available: ${Object.keys(spec.props).join(', ') || 'none'}.`);
        for (const event of Object.keys(n.on ?? {}))
          if (!spec.events.includes(event))
            add('unknown-event', `${n.type} has no event "${event}".`, `Available: ${spec.events.join(', ') || 'none'}.`);
        if (n.model && n.type !== 'input') add('bad-value', 'model is only for input.');
        for (const [key, value] of Object.entries(n.props ?? {})) {
          const p = specOf(key);
          const valid = p && checkValue(p.type, value);
          if (valid && !valid.ok) add('bad-value', `${key}: ${valid.reason}.`);
          if (document.blocks && (key === 'art' || key === 'skin') && typeof value === 'string' && !Object.hasOwn(document.arts, value))
            add('bad-value', `${key} names art "${value}", which this room does not have.`, `Available: ${Object.keys(document.arts).join(', ') || 'none'}.`);
        }
        // A light past its range is drawn clamped, so it is a warning (block world §5.9.5).
        const light = document.blocks ? lightFromProps(n.props ?? {}) : undefined;
        for (const o of light ? outOfRange(light, WARM_CABIN_SHADER) : [])
          add('light-range', `light-${o.field} ${o.set} is past what a light may set, so it is drawn as ${o.used}.`, `Set it to ${o.used} to say what is drawn.`, 'warning');
      }
      if (n.cell && (![n.cell.x, n.cell.y].every(Number.isSafeInteger) || ![n.cell.w, n.cell.h].every(v => Number.isSafeInteger(v) && v >= 1)))
        add('bad-value', 'its cell must be whole blocks, at least 1×1.');
      const own = typeof n.props?.skin === 'string' ? document.arts[n.props.skin] : undefined;
      const beneath = own ?? skin;
      if (document.blocks && beneath && n.type === 'text-frame' && !n.bind?.colour && !n.props?.outline) {
        const colour = typeof n.props?.colour === 'string' ? n.props.colour : pack.page.text;
        const bad = facesOf(beneath).find(ref => resolveRef(ref) && !allowedText(pack, ref).includes(colour));
        if (bad) add('pairing', `${colour} text is not recommended on ${bad}.`, `Recommended: ${allowedText(pack, bad).join(', ') || 'none'}.`, 'warning');
      }
      n.children?.forEach(c => walk(c, beneath));
    })(tree, undefined);
    if (mes.length > 1) out.push({ layer: 2, code: 'one-me', severity: 'error', page, node: mes[1], message: `page ${page} has ${mes.length} me nodes.`, fix: 'Keep one.' });
  }
  return out;
}
