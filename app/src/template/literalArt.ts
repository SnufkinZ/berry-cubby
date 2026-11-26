/** Build-time reader for literal art (block world §4.4 and §4.11). */
import { parse, NodeTypes, type ElementNode, type TemplateChildNode } from '@vue/compiler-dom';
import { resolveRef } from '../blocks/catalog.ts';
import type { Art, Sheet, State } from '../blocks/types.ts';

function attributes(node: ElementNode, allowed: string[]): Record<string, string> {
  const result: Record<string, string> = Object.create(null);
  for (const attr of node.props) {
    if (attr.type !== NodeTypes.ATTRIBUTE || !allowed.includes(attr.name)) throw Error('Invalid attribute on <' + node.tag + '>');
    result[attr.name] = attr.value?.content ?? '';
  }
  return result;
}

function elements(nodes: TemplateChildNode[]): ElementNode[] {
  const result: ElementNode[] = [];
  for (const n of nodes) {
    if (n.type === NodeTypes.COMMENT || (n.type === NodeTypes.TEXT && !n.content.trim())) continue;
    if (n.type !== NodeTypes.ELEMENT) throw Error('Expected literal art elements');
    result.push(n);
  }
  return result;
}

function integer(raw: string, signed = false): number {
  const n = Number(raw);
  if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(n) || (!signed && n < 0)) {
    throw Error('Invalid block coordinate: ' + raw);
  }
  return n;
}

function stretch(raw: string, w: number, h: number): Sheet['stretch'] {
  const [kind, ...args] = raw.trim().split(/\s+/);
  if (kind === 'fixed' && !args.length) return { kind };
  if (kind === 'nine' && args.length === 4) {
    const [top, right, bottom, left] = args.map(n => integer(n));
    if (top + bottom >= h || left + right >= w) throw Error('A nine stretch needs a nonempty centre');
    return { kind, top, right, bottom, left };
  }
  if (kind === 'repeat' && args.length && args.length % 3 === 0) {
    const result: Extract<Sheet['stretch'], { kind: 'repeat' }> = { kind };
    for (let i = 0; i < args.length; i += 3) {
      const axis = args[i];
      if ((axis !== 'x' && axis !== 'y') || result[axis]) throw Error('Invalid repeat axis');
      const a = integer(args[i + 1]), b = integer(args[i + 2]);
      if (a >= b || b > (axis === 'x' ? w : h)) throw Error('Invalid repeat interval');
      result[axis] = [a, b];
    }
    return result;
  }
  throw Error('Invalid stretch: ' + raw);
}

function readSheet(node: ElementNode): Sheet {
  if (node.tag !== 'sheet') throw Error('Expected <sheet>');
  const attrs = attributes(node, ['legend', 'stretch']);
  const legend: Record<string, string> = Object.create(null);
  for (const entry of (attrs.legend ?? '').trim().split(/\s+/).filter(Boolean)) {
    const match = /^([^.=\s])=(.+)$/.exec(entry);
    if (!match || Object.hasOwn(legend, match[1]) || !resolveRef(match[2])) throw Error('Invalid legend entry: ' + entry);
    legend[match[1]] = match[2];
  }
  if (node.children.some(n => n.type !== NodeTypes.TEXT)) throw Error('Sheet rows must be literal text');
  // Re-read only sheet text with whitespace preserved. Vue decodes entities
  // here too, so an escaped legend character occupies exactly one cell.
  const raw = node.children.map(n => n.loc.source).join('');
  const rows = parse(raw, { whitespace: 'preserve' }).children.map(n => {
    if (n.type !== NodeTypes.TEXT) throw Error('Expected literal sheet text');
    return n.content;
  }).join('').trim().split(/\r?\n/).map(r => r.trim());
  const w = rows[0].length, h = rows.length;
  if (!w || rows.some(r => r.length !== w)) throw Error('Sheet rows must have equal nonzero width');
  for (const row of rows) for (const ch of row) {
    if (ch !== '.' && !Object.hasOwn(legend, ch)) throw Error('Missing legend entry: ' + ch);
  }
  return { w, h, rows, legend, ...(attrs.stretch !== undefined && { stretch: stretch(attrs.stretch, w, h) }) };
}

function threshold(raw: string): number {
  if (!raw?.trim() || !Number.isFinite(Number(raw))) throw Error('Invalid step threshold');
  return Number(raw);
}

function checkDepth(art: Art) {
  // Only stacks that can be composed together count toward the per-cell cap.
  let candidates = art.frames?.sheets.slice() ?? [art.base, ...(art.steps?.sheets ?? [])];
  for (const state of ['checked', 'selected', 'disabled', 'pressed', 'focus'] as const) {
    const variant = art.states?.[state];
    const overlay = variant?.sheets;
    if (!overlay) continue;
    if (variant.replace) candidates.push(overlay);
    else candidates = candidates.map(stack => [...stack, ...overlay]);
  }
  for (const sheets of candidates) {
    if (sheets.length <= 16) continue;
    const counts = new Map<string, number>();
    for (const sheet of sheets) sheet.rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] !== '.') {
        const cell = x + ',' + y;
        const depth = (counts.get(cell) ?? 0) + 1;
        if (depth > 16) throw Error('Art exceeds the per-cell depth cap');
        counts.set(cell, depth);
      }
    });
  }
}

export function literalArt(node: ElementNode): [string, Art] {
  return buildArt(attributes(node, ART_ATTRIBUTES), node.children);
}

const ART_ATTRIBUTES = ['name', 'steps', 'fps', 'support', 'grain'];

function buildArt(attrs: Record<string, string>, children: TemplateChildNode[]): [string, Art] {
  if (!attrs.name || (attrs.grain !== undefined && attrs.grain !== 'block')) throw Error('Room art needs a name and block grain');
  const art: Art = { grain: 'block', base: [] };
  if (attrs.support !== undefined) {
    art.support = attrs.support.trim().split(/\s+/).filter(Boolean).map(run => {
      const parts = run.split(',').map(n => integer(n));
      if (parts.length !== 3 || parts[2] === 0) throw Error('Expected support x,y,w');
      const [x, y, w] = parts;
      return { x, y, w };
    });
  }
  const steps = new Map<number, Sheet[]>();
  const frames: Sheet[][] = [];
  for (const child of elements(children)) {
    if (child.tag === 'sheet') {
      art.base.push(readSheet(child));
      continue;
    }
    const sheets = elements(child.children).map(readSheet);
    if (child.tag === 'step') {
      const at = threshold(attributes(child, ['at']).at);
      if (steps.has(at) || !sheets.length) throw Error('Empty or duplicate step');
      steps.set(at, sheets);
    } else if (child.tag === 'state') {
      const state = attributes(child, ['name', 'replace', 'offset']);
      const name = state.name as State;
      if (!['pressed', 'disabled', 'focus', 'checked', 'selected'].includes(name) || art.states?.[name]) {
        throw Error('Unknown or duplicate state: ' + name);
      }
      const variant: NonNullable<Art['states']>[State] = {};
      if (sheets.length) variant.sheets = sheets;
      if (state.replace !== undefined) {
        if (!['', 'true', 'false'].includes(state.replace)) throw Error('Invalid state replace');
        if (state.replace !== 'false') variant.replace = true;
      }
      if (state.offset !== undefined) {
        const xy = state.offset.split(',').map(n => integer(n.trim(), true));
        if (xy.length !== 2) throw Error('Expected offset x,y');
        variant.offset = { x: xy[0], y: xy[1] };
      }
      (art.states ??= {})[name] = variant;
    } else if (child.tag === 'frame') {
      attributes(child, []);
      if (!sheets.length) throw Error('Empty frame');
      frames.push(sheets);
    } else throw Error('Unexpected art element <' + child.tag + '>');
  }
  if (attrs.steps !== undefined || steps.size) {
    const at = attrs.steps === undefined ? [...steps.keys()].sort((a, b) => a - b) : attrs.steps.split(',').map(threshold);
    if (at.length > 12 || at.some((n, i) => i > 0 && n <= at[i - 1]) || [...steps.keys()].some(n => !at.includes(n))) {
      throw Error('Invalid art steps (up to 12 ascending thresholds)');
    }
    const sheets = at.map((n, i) => {
      const layers = steps.get(n) ?? (i === 0 ? art.base : undefined);
      if (!layers?.length) throw Error('Missing sheets for step ' + n);
      return layers;
    });
    art.steps = { at, sheets };
  }
  if (frames.length || attrs.fps !== undefined) {
    const fps = Number(attrs.fps);
    if (!frames.length || ![4, 6, 8, 12].includes(fps)) throw Error('Frames need fps 4, 6, 8 or 12');
    art.frames = { fps: fps as 4 | 6 | 8 | 12, sheets: frames };
  }
  checkDepth(art);
  return [attrs.name, art];
}

export function customArt(attrs: Record<string, string | true>, content: string): [string, Art] {
  for (const key of Object.keys(attrs)) if (!ART_ATTRIBUTES.includes(key)) throw Error('Invalid art attribute: ' + key);
  const values = Object.fromEntries(Object.entries(attrs).map(([key, value]) => [key, value === true ? '' : value]));
  return buildArt(values, parse(content, { whitespace: 'preserve' }).children);
}
