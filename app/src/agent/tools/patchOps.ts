/**
 * Reads the ops she wrote for `room.change` (design_agent §4.5): checks their
 * shape, and turns `new.1`, `new.2`, … into the ids her patch may create.
 */
import { PAGE_NAME, type PatchOp } from '../../blocks/overlay';
import type { DataManifest, RoomTypes } from '../../protocol/persistence';
import type { TextPart } from '../../template/ast';
import type { parseExpr, parseHandler } from '../../template/expr';
import type { herScript } from '../../template/script';
import { writtenScript } from '../../template/storedScript';
import { Catalog } from '../../data/catalog';
import { typeOps, type Convert } from './typeOps';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const NEW = /^new\.([1-9]\d*)$/;
const MAX_DEPTH = 20;

export type OpsResult = { ok: true; ops: PatchOp[]; names: string[]; converts?: Convert[] } | { ok: false; error: string };

/** The template's own expression parser, loaded when she first changes a room. */
export interface ExprParser { parseExpr: typeof parseExpr; parseHandler: typeof parseHandler; herScript: typeof herScript }

/** The room's code as it is at the base she changes. */
export interface RoomCode {
  script: string;
  data?: DataManifest;
  /** The types the room is bound to, and the store's (data layer §4.1.1). */
  types?: RoomTypes;
  catalog?: Catalog;
}

export const MAX_SCRIPT_BYTES = 32 * 1024;

const FOR = /^\s*(?:\(\s*([A-Za-z_$][\w$]*)\s*(?:,\s*([A-Za-z_$][\w$]*)\s*)?\)|([A-Za-z_$][\w$]*))\s+(?:in|of)\s+([\s\S]+)$/;
/** A node's fields, as she may write them. */
const NODE_KEYS = new Set(['type', 'id', 'props', 'bind', 'on', 'text', 'children', 'cell', 'if', 'elseIf', 'else', 'for', 'key', 'model']);
const propName = (k: string) => (k === 'art-value' ? 'artValue' : k);

/** Without `code` she may not write code here. */
export function readOps(input: unknown, patch: string, parser: ExprParser, code?: RoomCode): OpsResult {
  if (!Array.isArray(input) || !input.length) return { ok: false, error: 'ops: give at least one operation' };
  const names = new Map<string, string>();
  const name = (written: string) => {
    const n = NEW.exec(written)?.[1];
    if (!n) return written;
    const id = `u.${patch}.${n}`;
    names.set(written, id);
    return id;
  };
  let error: string | undefined;
  const fail = (where: string, problem: string) => { error ??= `${where}: ${problem}`; };

  const parsed = <T>(read: (src: string) => T, v: unknown, where: string): T | undefined => {
    if (typeof v !== 'string') {
      fail(where, 'must be an expression written as a string');
      return undefined;
    }
    try {
      return read(v);
    } catch (e) {
      fail(where, e instanceof Error ? e.message : 'cannot be read');
      return undefined;
    }
  };
  const expr = (v: unknown, where: string) => parsed(parser.parseExpr, v, where);
  const textParts = (v: unknown, where: string): TextPart[] | undefined => {
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'string') {
      fail(where, 'text must be a string');
      return undefined;
    }
    const parts = v.split(/\{\{([\s\S]*?)\}\}/).map((part, i): TextPart => {
      const e = i % 2 ? expr(part.trim(), `${where}.text`) : undefined;
      return e ? { e } : part;
    });
    return parts.filter((p) => p !== '');
  };
  const binds = (v: Obj, where: string, nulls: boolean): Obj =>
    Object.fromEntries(Object.entries(v).map(([k, e]) => [propName(k), nulls && e === null ? null : expr(e, `${where}.bind.${k}`)]));
  const handlers = (v: Obj, where: string, nulls: boolean): Obj =>
    Object.fromEntries(Object.entries(v).map(([k, h]) => [k, nulls && h === null ? null : parsed(parser.parseHandler, h, `${where}.on.${k}`)]));
  const props = (v: Obj): Obj =>
    Object.fromEntries(Object.entries(v).map(([k, x]) => [propName(k), (k === 'art' || k === 'skin' || k === 'score') && typeof x === 'string' ? name(x) : x]));
  const cell = (v: unknown, where: string) => {
    if (!isObj(v) || !['x', 'y', 'w', 'h'].every((k) => Number.isSafeInteger(v[k]))) fail(where, 'cell must be {x, y, w, h} in whole blocks');
    return v;
  };
  const node = (v: unknown, where: string, depth: number): Obj => {
    if (!isObj(v)) {
      fail(where, 'must be a node object');
      return {};
    }
    if (depth > MAX_DEPTH) {
      fail(where, 'is nested too deep');
      return {};
    }
    if (!isText(v.type)) fail(where, 'needs a type');
    if (!isText(v.id) || !NEW.test(v.id)) fail(where, 'needs an id like "new.1"');
    for (const key of ['props', 'bind', 'on']) if (v[key] !== undefined && !isObj(v[key])) fail(where, `${key} must be an object`);
    if (v.cell !== undefined) cell(v.cell, where);
    if (v.children !== undefined && !Array.isArray(v.children)) fail(where, 'children must be a list');
    for (const key of Object.keys(v)) if (!NODE_KEYS.has(key)) fail(where, `has no field "${key}". Fields: ${[...NODE_KEYS].join(', ')}`);
    const text = textParts(v.text, where);
    let each: Obj | undefined;
    if (v.for !== undefined) {
      const m = typeof v.for === 'string' ? FOR.exec(v.for) : null;
      if (!m) fail(`${where}.for`, 'must look like "item in list" or "(item, index) in list"');
      else if (v.key === undefined) fail(where, 'for needs a key');
      else each = { each: m[1] ?? m[3], ...(m[2] && { index: m[2] }), in: expr(m[4], `${where}.for`), key: expr(v.key, `${where}.key`) };
    }
    const model = v.model === undefined ? undefined : expr(v.model, `${where}.model`);
    if (model && model.t !== 'id' && model.t !== 'mem') fail(`${where}.model`, 'must name a value');
    return {
      type: v.type,
      ...(v.cell !== undefined && { cell: v.cell }),
      ...(each && { for: each }),
      ...(v.if !== undefined && { if: expr(v.if, `${where}.if`) }),
      ...(v.elseIf !== undefined && { elseIf: expr(v.elseIf, `${where}.elseIf`) }),
      ...(v.else === true && { else: true }),
      ...(model && { model }),
      ...(isObj(v.bind) && { bind: binds(v.bind, where, false) }),
      ...(isObj(v.on) && { on: handlers(v.on, where, false) }),
      id: name(String(v.id)),
      ...(isObj(v.props) && { props: props(v.props) }),
      ...(text !== undefined && { text }),
      ...(Array.isArray(v.children) && { children: v.children.map((c, i) => node(c, `${where}.children[${i}]`, depth + 1)) }),
    };
  };
  const place = (v: unknown, where: string): Obj => {
    if (isObj(v)) {
      if (isText(v.after)) return { after: name(v.after) };
      if (isText(v.before)) return { before: name(v.before) };
      if (v.first === true) return { first: true };
      if (v.last === true) return { last: true };
      if (v.cell !== undefined) return { cell: cell(v.cell, where) };
    }
    fail(where, 'must be {after}, {before}, {first:true}, {last:true} or {cell:{x,y,w,h}}');
    return {};
  };
  const art = (v: unknown, where: string) => {
    const sheets = (list: unknown, at: string) => {
      if (!Array.isArray(list)) return fail(at, 'must be a list of sheets');
      list.forEach((s, i) => {
        if (!isObj(s) || !Number.isSafeInteger(s.w) || !Number.isSafeInteger(s.h) || !isObj(s.legend)
          || !Object.values(s.legend).every((b) => typeof b === 'string') || !Array.isArray(s.rows) || !s.rows.every((r) => typeof r === 'string'))
          fail(`${at}[${i}]`, 'must be {w, h, legend, rows}');
      });
    };
    const stacks = (list: unknown, at: string) => {
      if (!Array.isArray(list)) return fail(at, 'must be a list');
      list.forEach((s, i) => sheets(s, `${at}[${i}]`));
    };
    if (!isObj(v)) return fail(where, 'must be an art object');
    sheets(v.base, `${where}.base`);
    if (v.steps !== undefined) {
      if (!isObj(v.steps) || !Array.isArray(v.steps.at)) fail(`${where}.steps`, 'must be {at, sheets}');
      else stacks(v.steps.sheets, `${where}.steps.sheets`);
    }
    if (v.frames !== undefined) {
      if (!isObj(v.frames)) fail(`${where}.frames`, 'must be {sheets, fps}');
      else stacks(v.frames.sheets, `${where}.frames.sheets`);
    }
    if (v.states !== undefined) {
      if (!isObj(v.states)) fail(`${where}.states`, 'must be an object');
      else {
        for (const [k, s] of Object.entries(v.states)) {
          if (!isObj(s)) fail(`${where}.states.${k}`, 'must be an object');
          else if (s.sheets !== undefined) sheets(s.sheets, `${where}.states.${k}.sheets`);
        }
      }
    }
  };

  let written: string | undefined;
  const script = (op: Obj, where: string) => {
    if (!code) return fail(where, 'you cannot change the code of a room on this device');
    if (op.op === 'script') {
      if (typeof op.script !== 'string') return fail(where, 'script needs "script": the whole script');
      written = op.script;
      return;
    }
    const { find, with: by } = op;
    if (!isText(find) || typeof by !== 'string') return fail(where, 'script.edit needs "find" and "with"');
    const now = written ?? writtenScript(code.script);
    const times = now.split(find).length - 1;
    if (times !== 1) return fail(where, `"find" occurs ${times} times in the script; it must occur exactly once. room.view script shows it`);
    written = now.split(find).join(by);
  };

  const types = code && typeOps(code.catalog ?? new Catalog([]), code.types);
  let typed = false;
  const ops = input.flatMap((op, i): Obj[] => {
    const where = `ops[${i}]`;
    if (isObj(op) && (op.op === 'type.put' || op.op === 'type.rename' || op.op === 'type.remove')) {
      if (!types) { fail(where, 'you cannot define record types on this device'); return []; }
      typed = true;
      return types.read(op, problem => fail(where, problem));
    }
    if (isObj(op) && (op.op === 'script' || op.op === 'script.edit')) {
      script(op, where);
      return [];
    }
    return [one(op, where)];
  });
  if (code && written !== undefined && !error) {
    if (new TextEncoder().encode(written).length > MAX_SCRIPT_BYTES) fail('script', `is larger than ${MAX_SCRIPT_BYTES / 1024} KiB`);
    else {
      try {
        const made = parser.herScript(written, code.data, types!.known());
        ops.push({ op: 'script', ...made });
        ops.push(...types!.bind(made.data));
      } catch (e) {
        fail('script', e instanceof Error ? e.message : 'cannot be read');
      }
    }
  }
  if (code && typed && written === undefined && !error) ops.push(...types!.bind(code.data));
  if (error) return { ok: false, error };
  return { ok: true, ops: ops as unknown as PatchOp[], names: [...names].map(([from, to]) => `${from} = ${to}`), ...(types?.converts.length && { converts: types.converts }) };

  function pageName(v: unknown, where: string): string {
    if (typeof v !== 'string' || !PAGE_NAME.test(v)) fail(where, 'a page name is lowercase letters, digits and dashes, starting with a letter');
    return String(v);
  }

  function one(op: unknown, where: string): Obj {
    if (!isObj(op)) {
      fail(where, 'must be an object');
      return {};
    }
    const target = (key: string) => {
      if (!isText(op[key])) fail(where, `${String(op.op)} needs "${key}"`);
      return name(String(op[key]));
    };
    const object = (key: string): Obj => {
      const v = op[key];
      if (isObj(v)) return v;
      fail(where, `${String(op.op)} needs "${key}"`);
      return {};
    };
    switch (op.op) {
      case 'add': return { op: 'add', parent: target('parent'), at: place(op.at, `${where}.at`), node: node(op.node, `${where}.node`, 0) };
      case 'remove': return { op: 'remove', node: target('node') };
      case 'move': return { op: 'move', node: target('node'), ...(op.parent != null && { parent: target('parent') }), at: place(op.at, `${where}.at`) };
      case 'set': return { op: 'set', node: target('node'), props: props(object('props')) };
      case 'bind': return { op: 'bind', node: target('node'), bind: binds(object('bind'), where, true) };
      case 'on': return { op: 'on', node: target('node'), on: handlers(object('on'), where, true) };
      case 'text': {
        const text = textParts(op.text, where);
        return { op: 'text', node: target('node'), ...(text !== undefined && { text }) };
      }
      case 'hide':
        if (typeof op.hidden !== 'boolean') fail(where, 'hide needs "hidden": true or false');
        return { op: 'hide', node: target('node'), hidden: op.hidden };
      case 'art.put':
        art(op.art, `${where}.art`);
        return { op: 'art.put', name: target('name'), art: op.art };
      case 'art.remove': return { op: 'art.remove', name: target('name') };
      case 'page.add': {
        const page = node(op.node, `${where}.node`, 0);
        if (op.node !== undefined && isObj(op.node) && op.node.type !== 'page') fail(`${where}.node`, 'must be a node of type "page"');
        if (op.after !== undefined && !isText(op.after)) fail(where, '"after" must name a page');
        return { op: 'page.add', name: pageName(op.name, where), node: page, ...(isText(op.after) && { after: op.after }) };
      }
      case 'page.remove': return { op: 'page.remove', name: pageName(op.name, where) };
      case 'page.rename': return { op: 'page.rename', name: pageName(op.name, where), to: pageName(op.to, `${where}.to`) };
      case 'score.put':
        if (typeof op.abc !== 'string' || !op.abc.trim()) fail(where, 'score.put needs "abc": the score text');
        if (isText(op.name) && !NEW.test(op.name) && !op.name.startsWith('u.'))
          fail(where, `a new score is named like a new node, new.1, new.2 …; "${op.name}" is not. Its title goes in the T: line`);
        return { op: 'score.put', name: target('name'), abc: String(op.abc ?? '') };
      case 'score.remove': return { op: 'score.remove', name: target('name') };
      case 'wall.place':
      case 'wall.lift': {
        const field = (key: string) => {
          if (!isText(op[key])) fail(where, `${op.op} needs "${key}" as text`);
          return String(op[key] ?? '');
        };
        return {
          op: op.op, score: target('score'), voice: field('voice'), at: field('at'), pitch: field('pitch'),
          ...(op.op === 'wall.place' && { len: field('len') }),
        };
      }
      case 'room.set': {
        if (op.title !== undefined && !isText(op.title)) fail(where, '"title" must be text');
        if (op.icon !== undefined && op.icon !== null && !isText(op.icon)) fail(where, '"icon" must name an art, or be null');
        if (op.title === undefined && op.icon === undefined) fail(where, 'room.set needs "title" or "icon"');
        return { op: 'room.set', ...(isText(op.title) && { title: op.title }), ...(op.icon === null ? { icon: null } : isText(op.icon) ? { icon: name(op.icon) } : {}) };
      }
      default:
        fail(where, `unknown op ${JSON.stringify(op.op)}. Ops: add, remove, move, set, bind, on, text, hide, art.put, art.remove, page.add, page.remove, page.rename, room.set, score.put, score.remove, wall.place, wall.lift${code ? ', script, script.edit, type.put, type.rename, type.remove' : ''}`);
        return {};
    }
  }
}
