/**
 * Her view of a room, as plain text (docs/design_her_view.md §4.3). It reads
 * the head and its render and never changes anything (§5.3).
 */
import type { Art, Sheet } from '../blocks/types';
import { hashObject } from '../history/objects';
import type { HistoryEntry, Provenance, RoomDocument } from '../history/types';
import type { Box, PageBox } from '../render/blocks/pageLayout';
import type { Row, TypeName } from '../protocol/persistence';
import { specsOf, typesWith } from '../data/schema';
import type { TreeNode } from '../template/ast';
import { exprText, handlerText } from '../template/exprText';
import { writtenScript } from '../template/storedScript';
import { parseScore } from '../music/abc';
import { loudness, loudnessText, planLimiter } from '../music/loudness';
import { notePeak } from '../music/player';
import type { Render } from './trialRender';
import { lightLines } from './lightsView';

export type ViewPart = 'units' | 'map' | 'relations' | 'data' | 'blocks' | 'history' | 'script' | 'music';
export const VIEW_PARTS: readonly ViewPart[] = ['units', 'map', 'relations', 'data', 'blocks', 'history', 'script', 'music'];
export const VIEW_CAP = 4096;
/** One map character covers this many blocks per side (building system §15). */
export const MAP_CELL = 9;
const REGION_MAX = 48;
const TEXT_MAX = 40;

export interface ViewRequest {
  room: string;
  page?: string;
  parts: ViewPart[];
  node?: string;
  region?: Box;
  /** The document of her draft, instead of the head's. */
  draft?: RoomDocument;
}

export interface ViewSources {
  head(room: string): { version: number; document: RoomDocument };
  history(room: string): HistoryEntry[];
  provenance(room: string, node: string): Provenance | null | undefined;
  pins(room: string): string[];
  /** The head's page in the `current` variant, through the render cache. */
  render(r: { room: string; page: string; version: number; document: RoomDocument; draft?: true }): Promise<Render>;
  records(room: string, document: RoomDocument, type: TypeName): { total: number; items: Row[] };
  /** Where her body is, in words. */
  body?(room: string): string | undefined;
  /** The warnings from the head's last check. */
  warnings?(room: string, document: RoomDocument): string[];
}

export class ViewError extends Error {
  constructor(readonly code: 'unknown-page' | 'unknown-node' | 'bad-region' | 'no-draft', detail: string) {
    super(detail);
  }
}

export function createHerView(src: ViewSources) {
  return {
    async view(r: ViewRequest): Promise<string> {
      const head = src.head(r.room);
      const { version } = head;
      const document = r.draft ?? head.document;
      const page = r.page ?? document.pages[0]?.name;
      const tree = document.pages.find(p => p.name === page)?.tree;
      if (!page || !tree) throw new ViewError('unknown-page', `No page "${r.page}" in ${r.room}. Pages: ${document.pages.map(p => p.name).join(', ')}`);
      const stored = new Map<string, TreeNode>();
      const parents = new Map<string, string>();
      (function walk(n: TreeNode, parent?: string) {
        stored.set(n.id, n);
        if (parent !== undefined) parents.set(n.id, parent);
        n.children?.forEach(c => walk(c, n.id));
      })(tree);
      if (r.node !== undefined && !stored.has(r.node)) throw new ViewError('unknown-node', `No node "${r.node}" on page ${page}`);
      if (r.region && (r.region.w < 1 || r.region.h < 1 || r.region.w > REGION_MAX || r.region.h > REGION_MAX))
        throw new ViewError('bad-region', `A region is 1 to ${REGION_MAX} blocks per side`);
      const needsRender = r.parts.some(p => p !== 'data' && p !== 'history' && p !== 'script' && p !== 'music');
      const render = needsRender ? await src.render({ room: r.room, page, version, document, ...(r.draft && { draft: true as const }) }) : undefined;
      const ctx: Ctx = { src, room: r.room, document, tree, stored, parents, render };
      const others = document.pages.length > 1 ? ` pages:${document.pages.map(p => p.name).join(',')}` : '';
      const header = `room:${r.room} page:${page}${others} ${r.draft ? 'draft on ' : ''}version:${version}` + (src.body?.(r.room) ? ` her:${src.body(r.room)}` : '');
      const parts = r.parts.filter((p, i) => r.parts.indexOf(p) === i).map(part => ({ part, text: PART[part](ctx, r) }));
      return fit(header, parts);
    },
  };
}

interface Ctx {
  src: ViewSources;
  room: string;
  document: RoomDocument;
  tree: TreeNode;
  stored: Map<string, TreeNode>;
  parents: Map<string, string>;
  render?: Render;
}

const PART: Record<ViewPart, (c: Ctx, r: ViewRequest) => string> = { units, map, relations, data, blocks, history, script, music };

/** Joins the header and parts under the cap; later parts are cut whole, and the view says which. */
export function fit(header: string, parts: { part: ViewPart; text: string }[]): string {
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  let out = header;
  const cut: ViewPart[] = [];
  for (const { part, text } of parts) {
    const block = `\n\n[${part}]\n${text}`;
    if (!cut.length && bytes(out + block) + 80 <= VIEW_CAP) out += block;
    else cut.push(part);
  }
  if (cut.length && cut.length === parts.length && parts.length) {
    // Even the first part is too long: keep whole lines of it.
    const first = parts[0];
    let block = `\n\n[${first.part}]`;
    for (const line of first.text.split('\n')) {
      if (bytes(out + block + '\n' + line) + 80 > VIEW_CAP) break;
      block += '\n' + line;
    }
    return out + block + `\n… cut at ${VIEW_CAP} bytes: rest of ${first.part}` + (cut.length > 1 ? `, ${cut.slice(1).join(', ')}` : '');
  }
  return cut.length ? out + `\n\n… cut at ${VIEW_CAP} bytes: ${cut.join(', ')}` : out;
}

// ── units ────────────────────────────────────────────────────────────────

/** Rendered nodes of a template node: itself, or its v-for copies (`id#key`). */
function copies(render: Render | undefined, id: string) {
  if (!render) return [];
  return [...render.nodes.keys()].filter(k => k === id || (k.startsWith(id + '#')));
}

const cut40 = (s: string) => (s.length > TEXT_MAX ? s.slice(0, TEXT_MAX - 1) + '…' : s);
const SHOWN_PROPS = 8;

function marks(c: Ctx, n: TreeNode, pins: Set<string>): string[] {
  const out: string[] = [];
  if (pins.has(n.id)) out.push('[pinned]');
  if (n.props?.['prefer-not-to-move']) out.push('[prefer-not-to-move]');
  if (n.props?.hidden) out.push('[hidden]');
  const p = c.src.provenance(c.room, n.id);
  const last = p?.lastChanged ?? (p && p.created !== 'blueprint' ? p.created : undefined);
  if (last?.actor === 'her') out.push('[hers]');
  if (last?.actor === 'user') out.push('[user]');
  return out;
}

function units(c: Ctx): string {
  const pins = new Set(c.src.pins(c.room));
  const lines: string[] = [];
  (function walk(n: TreeNode, depth: number) {
    const bits = [n.id, n.type];
    if (n.for) bits.push(`for=${JSON.stringify(`${n.for.index ? `(${n.for.each}, ${n.for.index})` : n.for.each} in ${exprText(n.for.in)}`)} key=${exprText(n.for.key)}`);
    if (n.if) bits.push(`if=${exprText(n.if)}`);
    if (n.elseIf) bits.push(`elseIf=${exprText(n.elseIf)}`);
    if (n.else) bits.push('else');
    if (n.model) bits.push(`model=${exprText(n.model)}`);
    const props = Object.entries(n.props ?? {}).filter(([k, v]) => k !== 'hidden' && k !== 'prefer-not-to-move' && (typeof v !== 'object' || v === null));
    for (const [k, v] of props.slice(0, SHOWN_PROPS)) bits.push(`${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`);
    for (const [k, e] of Object.entries(n.bind ?? {}).slice(0, SHOWN_PROPS)) bits.push(`${k}={${exprText(e)}}`);
    for (const [k, h] of Object.entries(n.on ?? {})) bits.push(`@${k}=${handlerText(h)}`);
    if (n.cell) bits.push(`cell=${n.cell.x},${n.cell.y}` + (n.cell.w || n.cell.h ? ` ${n.cell.w ?? '?'}×${n.cell.h ?? '?'}` : ''));
    const shown = copies(c.render, n.id);
    const label = shown.length ? c.render!.labels.get(shown[0])?.text : undefined;
    const written = n.text?.map(t => (typeof t === 'string' ? t : `{{ ${exprText(t.e)} }}`)).join('');
    const text = label ?? written;
    if (text) bits.push(JSON.stringify(cut40(text)));
    if (written && written !== text && n.text!.some(t => typeof t !== 'string')) bits.push(`written ${JSON.stringify(written)}`);
    if (n.for) bits.push(`(${shown.length} item${shown.length === 1 ? '' : 's'})`);
    else if (c.render && !shown.length) bits.push('(not shown)');
    bits.push(...marks(c, n, pins));
    lines.push('  '.repeat(depth) + bits.join('  '));
    n.children?.forEach(ch => walk(ch, depth + 1));
  })(c.tree, 0);
  return lines.join('\n');
}

// ── map ──────────────────────────────────────────────────────────────────

/** The template id a rendered id came from. */
const templateId = (id: string) => id.split('#')[0];

function map(c: Ctx): string {
  const r = c.render!;
  const page = r.boxes[0];
  const cols = Math.ceil(page.w / MAP_CELL), rows = Math.ceil(page.h / MAP_CELL);
  const order = new Map(r.pieces.map((p, i) => [p.id, i]));
  const width = 3;
  const lines: string[] = [];
  for (let gy = 0; gy < rows; gy++) {
    let line = '';
    for (let gx = 0; gx < cols; gx++) {
      let best: string | undefined;
      let bestOrder = -1;
      for (let y = gy * MAP_CELL; y < Math.min(page.h, (gy + 1) * MAP_CELL); y++)
        for (let x = gx * MAP_CELL; x < Math.min(page.w, (gx + 1) * MAP_CELL); x++) {
          const t = r.top(x, y);
          if (!t || t.node === r.root) continue;
          const o = order.get(t.node) ?? -1;
          if (o > bestOrder) { bestOrder = o; best = t.node; }
        }
      const node = best ? r.nodes.get(best) : undefined;
      const mark = !best ? '.' : node?.type === 'me' ? 'me' : templateId(best);
      line += mark.slice(0, width).padEnd(width + 1);
    }
    lines.push(line.trimEnd());
  }
  return `${cols}×${rows} cells, each ${MAP_CELL}×${MAP_CELL} blocks; page ${page.w}×${page.h} blocks\n` + lines.join('\n');
}

// ── relations ────────────────────────────────────────────────────────────

function topLevel(r: Render): PageBox[] {
  const root = r.nodes.get(r.root)!;
  const out: string[] = [];
  for (const id of root.children ?? []) {
    const n = r.nodes.get(id);
    if (n?.type === 'canvas') out.push(...(n.children ?? []));
    else out.push(id);
  }
  const byId = new Map(r.boxes.map(b => [b.id, b]));
  return out.map(id => byId.get(id)).filter((b): b is PageBox => !!b);
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function relations(c: Ctx): string {
  const r = c.render!;
  const page = r.boxes[0];
  const tops = topLevel(r);
  const lines: string[] = [];
  const edges: [string, (b: Box) => number][] = [['left', b => b.x], ['right', b => b.x + b.w], ['top', b => b.y], ['bottom', b => b.y + b.h]];
  for (const [name, at] of edges) {
    const groups = new Map<number, string[]>();
    for (const b of tops) groups.set(at(b), [...(groups.get(at(b)) ?? []), b.id]);
    for (const [v, ids] of groups) if (ids.length > 1) lines.push(`aligned ${name} at ${v}: ${ids.join(', ')}`);
  }
  for (const b of tops) {
    const below = tops.filter(o => o !== b && o.y >= b.y + b.h && o.x < b.x + b.w && b.x < o.x + o.w);
    const free = (below.length ? Math.min(...below.map(o => o.y)) : page.h) - (b.y + b.h);
    const right = tops.filter(o => o !== b && o.x >= b.x + b.w && o.y < b.y + b.h && b.y < o.y + o.h);
    const beside = (right.length ? Math.min(...right.map(o => o.x)) : page.w) - (b.x + b.w);
    lines.push(`${b.id} at ${b.x},${b.y} ${b.w}×${b.h}: ${free} free below, ${beside} free right`);
  }
  const order = new Map(r.pieces.map((p, i) => [p.id, i]));
  for (let i = 0; i < tops.length; i++)
    for (let j = i + 1; j < tops.length; j++) {
      const [a, b] = [tops[i], tops[j]];
      if (!overlaps(a, b)) continue;
      const upper = (order.get(b.id) ?? j) > (order.get(a.id) ?? i) ? b : a;
      lines.push(`overlap: ${a.id} and ${b.id}; ${upper.id} draws on top`);
    }
  for (const n of c.stored.values()) {
    if (!n.for) continue;
    const parent = c.parents.get(n.id);
    lines.push(`${parent ?? n.id} grows with ${exprText(n.for.in)} (${copies(r, n.id).length} items now)`);
  }
  lines.push(...lightLines(r.pieces, id => r.nodes.get(id)?.light, page.w, r.screenRows ?? page.h));
  for (const w of c.src.warnings?.(c.room, c.document) ?? []) lines.push(w);
  return lines.join('\n') || 'nothing on the page';
}

// ── data ─────────────────────────────────────────────────────────────────

function data(c: Ctx): string {
  const manifest = c.document.data;
  const types = [...new Set([...(manifest?.read ?? []), ...(manifest?.write ?? [])])];
  if (!types.length) return 'this room reads no records';
  return types.map(type => {
    const { total, items } = c.src.records(c.room, c.document, type);
    const spec = typesWith(specsOf(c.document.types))(type);
    const key = Object.keys(spec ?? items[0] ?? {}).find(f => !['title', 'body', 'id', 'type', 'owner', 'createdAt', 'updatedAt'].includes(f));
    const shown = items.slice(0, 5).map(row => {
      const title = row.title ?? row.body ?? row.id;
      const extra = key && row[key] !== undefined ? ` (${key}=${row[key]})` : '';
      return `  ${JSON.stringify(cut40(String(title)))}${extra}`;
    });
    return [`${type}: ${total}`, ...shown, ...(total > shown.length ? [`  … ${total - shown.length} more`] : [])].join('\n');
  }).join('\n');
}

// ── blocks ───────────────────────────────────────────────────────────────

function sheetText(s: Sheet, title: string) {
  const legend = Object.entries(s.legend).map(([ch, ref]) => `${ch}=${ref}`).join(' ');
  return [`${title} ${s.w}×${s.h} legend: ${legend}`, ...s.rows].join('\n');
}

function artText(name: string, art: Art) {
  const out = [`art "${name}" grain=${art.grain}`];
  art.base.forEach((s, i) => out.push(sheetText(s, `base sheet ${i + 1}`)));
  for (const [state, v] of Object.entries(art.states ?? {}))
    (v?.sheets ?? []).forEach((s, i) => out.push(sheetText(s, `${state}${v?.replace ? ' (replaces)' : ''} sheet ${i + 1}`)));
  art.steps?.sheets.forEach((stack, k) => stack.forEach((s, i) => out.push(sheetText(s, `step ${art.steps!.at[k]} sheet ${i + 1}`))));
  art.frames?.sheets.forEach((stack, k) => stack.forEach((s, i) => out.push(sheetText(s, `frame ${k + 1} sheet ${i + 1}`))));
  return out.join('\n');
}

function blocks(c: Ctx, r: ViewRequest): string {
  if (r.node !== undefined && !r.region) {
    const n = c.stored.get(r.node)!;
    const names = [n.props?.skin, n.props?.art].filter((v): v is string => typeof v === 'string');
    if (!names.length) {
      // Bound art: name the art the node shows now.
      const hashes = new Map(Object.entries(c.document.arts).map(([name, a]) => [hashObject(a), name]));
      const shown = copies(c.render, r.node).map(id => c.render!.nodes.get(id)!).flatMap(x => [x.skin, x.art]);
      names.push(...shown.map(h => h && hashes.get(h)).filter((v): v is string => !!v));
    }
    if (!names.length) return `${r.node} has no art of its own`;
    return [...new Set(names)].map(name => {
      const art = c.document.arts[name];
      return art ? artText(name, art) : `art "${name}" is not in this room`;
    }).join('\n\n');
  }
  const rr = c.render!;
  const page = rr.boxes[0];
  const region = r.region ?? { x: 0, y: 0, w: Math.min(REGION_MAX, page.w), h: Math.min(REGION_MAX, page.h) };
  const legend = new Map<string, string>();
  const symbols = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const rows: string[] = [];
  const deep: string[] = [];
  for (let y = region.y; y < region.y + region.h; y++) {
    let row = '';
    for (let x = region.x; x < region.x + region.w; x++) {
      const t = rr.top(x, y);
      if (!t) { row += '.'; continue; }
      let ch = legend.get(t.block);
      if (!ch) {
        ch = symbols[legend.size] ?? '?';
        legend.set(t.block, ch);
      }
      row += ch;
      if (t.depth > 1) deep.push(`${x},${y}:${t.depth}`);
    }
    rows.push(row);
  }
  const head = `region ${region.x},${region.y} ${region.w}×${region.h}` + (r.region ? '' : ' (page from its top-left)');
  const key = [...legend].map(([ref, ch]) => `${ch}=${ref}`).join(' ');
  return [head, `legend: ${key || '(empty)'}`, ...rows, ...(deep.length ? [`stacked (x,y:depth): ${deep.join(' ')}`] : [])].join('\n');
}

// ── script ───────────────────────────────────────────────────────────────

/** The script as it was written, without the compiler's first and last line. */
function script(c: Ctx): string {
  return writtenScript(c.document.script) || '(no script)';
}

// ── music ────────────────────────────────────────────────────────────────

/**
 * The room's scores (design_music §4.7): each with its title, voices, bars,
 * length and loudness table; with node naming a music wall, its score's text.
 */
function music(c: Ctx, r: ViewRequest): string {
  const scores = c.document.scores ?? {};
  const names = Object.keys(scores);
  if (!names.length) return '(no scores)';
  const walls = new Map<string, string[]>();
  for (const n of c.stored.values())
    if (n.type === 'music' && typeof n.props?.score === 'string') walls.set(n.props.score, [...(walls.get(n.props.score) ?? []), n.id]);
  const asked = r.node !== undefined ? c.stored.get(r.node) : undefined;
  const shown = asked?.type === 'music' ? String(asked.props?.score ?? '') : undefined;
  const out = names.map((name) => {
    const score = parseScore(scores[name], name);
    const seconds = Math.round((score.length.n / score.length.d) * score.secondsPerWhole);
    const voices = score.voices.map((v) => `${v.id} ${v.instrument}`).join(', ');
    const on = walls.get(name);
    const lines = [
      `score ${name} "${score.title}": voices ${voices}; ${score.bars} bars, ${seconds}s${on ? `; walls on this page: ${on.join(', ')}` : ''}`,
      loudnessText(score, loudness(score, planLimiter(score, notePeak(score)))),
    ];
    if (name === shown) lines.push('text:', scores[name]);
    return lines.join('\n');
  });
  if (shown === undefined) out.push('The text of a score: view music with node set to its wall.');
  return out.join('\n\n');
}

// ── history ──────────────────────────────────────────────────────────────

function history(c: Ctx, r: ViewRequest): string {
  const entries = c.src.history(c.room).slice(-10);
  const lines = entries.map(e => {
    const ids = [...e.changes.added.map(i => '+' + i), ...e.changes.removed.map(i => '-' + i), ...e.changes.changed.map(i => '~' + i)];
    const undid = e.actor === 'user' && e.affectsHers && (e.kind === 'undo' || e.changes.removed.length) ? '  ← undid yours' : '';
    return `v${e.version} ${e.actor} ${e.kind}${e.reason ? ` "${cut40(e.reason)}"` : ''}${ids.length ? ' ' + ids.join(' ') : ''}${e.script ? ' (code)' : ''}${undid}`;
  });
  if (r.node !== undefined) {
    const p = c.src.provenance(c.room, r.node);
    const who = (a: Exclude<Provenance['created'], 'blueprint'>) => `${a.actor} at v${a.version}${a.reason ? ` "${cut40(a.reason)}"` : ''}`;
    lines.push(`${r.node}: created ${!p || p.created === 'blueprint' ? 'by the blueprint' : 'by ' + who(p.created)}` +
      (p?.lastChanged ? `, last changed by ${who(p.lastChanged)}` : ''));
  }
  return lines.join('\n') || 'no history yet';
}
