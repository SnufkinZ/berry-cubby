/**
 * Reads the ops she wrote for `room.change` (design_agent §4.5): checks their
 * shape, and turns `new.1`, `new.2`, … into the ids her patch may create.
 */
import type { PatchOp } from '../../blocks/overlay';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const NEW = /^new\.([1-9]\d*)$/;
const MAX_DEPTH = 20;

export type OpsResult = { ok: true; ops: PatchOp[]; names: string[] } | { ok: false; error: string };

export function readOps(input: unknown, patch: string): OpsResult {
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

  const textParts = (v: unknown, where: string): unknown => {
    if (v === undefined || v === null) return undefined;
    if (typeof v === 'string') return [v];
    if (Array.isArray(v) && v.every((p) => typeof p === 'string' || isObj(p))) return v;
    fail(where, 'text must be a string');
    return undefined;
  };
  const props = (v: Obj): Obj =>
    Object.fromEntries(Object.entries(v).map(([k, x]) => [k, (k === 'art' || k === 'skin') && typeof x === 'string' ? name(x) : x]));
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
    const { text: written, ...rest } = v;
    const text = textParts(written, where);
    return {
      ...rest,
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

  const ops = input.map((op, i): Obj => {
    const where = `ops[${i}]`;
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
      case 'bind': return { op: 'bind', node: target('node'), bind: object('bind') };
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
      default:
        fail(where, `unknown op ${JSON.stringify(op.op)}. Ops: add, remove, move, set, bind, text, hide, art.put, art.remove`);
        return {};
    }
  });
  if (error) return { ok: false, error };
  return { ok: true, ops: ops as unknown as PatchOp[], names: [...names].map(([from, to]) => `${from} = ${to}`) };
}
