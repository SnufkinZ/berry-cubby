/**
 * Evaluates the restricted expression tree (docs/ui/design_renderer.md §4.1,
 * §5.5). Reads only own properties (and `length`), calls only named script
 * functions and provided helpers, and never reaches prototypes.
 */
import { unref } from '@vue/reactivity';

import type { Segment } from '../protocol/index.ts';
import type { Expr } from '../template/ast.ts';

export class EvalError extends Error {}

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

export interface Env {
  /** Loop variables and `$event`: checked first. */
  locals: Record<string, unknown>;
  /** What the room's `setup` returned; refs are unwrapped when read. */
  bindings: Record<string, unknown>;
  helpers: Record<string, unknown>;
  system?: Record<string, unknown>;
}

function has(o: object, k: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, k);
}

export function lookup(name: string, env: Env): unknown {
  if (env.system && has(env.system, name)) return env.system[name];
  if (has(env.locals, name)) return env.locals[name];
  if (has(env.bindings, name)) return unref(env.bindings[name]);
  if (has(env.helpers, name)) return env.helpers[name];
  throw new EvalError(`unknown name "${name}"`);
}

export function readProperty(o: unknown, key: unknown): unknown {
  const k = typeof key === 'number' ? String(key) : key;
  if (typeof k !== 'string') throw new EvalError('property names must be strings or numbers');
  if (FORBIDDEN.has(k)) throw new EvalError(`property "${k}" cannot be read`);
  if (typeof o === 'string') {
    if (k === 'length') return o.length;
    return /^\d+$/.test(k) ? o[Number(k)] : undefined;
  }
  if (o === null || typeof o !== 'object') return undefined;
  if (Array.isArray(o) && k === 'length') return o.length;
  return has(o, k) ? (o as Record<string, unknown>)[k] : undefined;
}

function callable(f: string, env: Env): (...args: unknown[]) => unknown {
  const [head, method] = f.split('.');
  let fn: unknown = lookup(head, env);
  if (method !== undefined) {
    if (!has(env.helpers, head)) throw new EvalError(`"${f}" is not a helper`);
    fn = readProperty(fn, method);
  }
  if (typeof fn !== 'function') throw new EvalError(`"${f}" is not a function`);
  return fn as (...args: unknown[]) => unknown;
}

export function evaluate(e: Expr, env: Env): unknown {
  switch (e.t) {
    case 'lit':
      return e.v;
    case 'undef':
      return undefined;
    case 'id':
      return lookup(e.n, env);
    case 'mem': {
      const o = evaluate(e.o, env);
      if (o === null || o === undefined) {
        if (e.opt) return undefined;
        throw new EvalError('cannot read a property of nothing');
      }
      return readProperty(o, evaluate(e.p, env));
    }
    case 'un': {
      const a = evaluate(e.a, env);
      return e.op === '!' ? !a : e.op === '-' ? -(a as number) : +(a as number);
    }
    case 'bin': {
      const l = evaluate(e.l, env) as any;
      const r = evaluate(e.r, env) as any;
      switch (e.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return l / r;
        case '%': return l % r;
        case '<': return l < r;
        case '<=': return l <= r;
        case '>': return l > r;
        case '>=': return l >= r;
        case '===': return l === r;
        case '!==': return l !== r;
        // eslint-disable-next-line eqeqeq
        case '==': return l == r;
        // eslint-disable-next-line eqeqeq
        case '!=': return l != r;
      }
      break;
    }
    case 'log': {
      const l = evaluate(e.l, env);
      if (e.op === '&&') return l ? evaluate(e.r, env) : l;
      if (e.op === '||') return l ? l : evaluate(e.r, env);
      return l ?? evaluate(e.r, env);
    }
    case 'cond':
      return evaluate(e.c, env) ? evaluate(e.a, env) : evaluate(e.b, env);
    case 'call':
      return callable(e.f, env)(...e.args.map((a) => evaluate(a, env)));
    case 'arr':
      return e.items.map((a) => evaluate(a, env));
    case 'obj': {
      const o: Record<string, unknown> = {};
      for (const p of e.props) o[p.k] = evaluate(p.v, env);
      return o;
    }
    case 'tpl': {
      let s = e.quasis[0] ?? '';
      e.exprs.forEach((x, i) => {
        s += String(evaluate(x, env) ?? '') + (e.quasis[i + 1] ?? '');
      });
      return s;
    }
  }
  throw new EvalError('unsupported expression');
}

export function isSegmentObject(v: unknown): v is Exclude<Segment, string> {
  if (!v || typeof v !== 'object') return false;
  const k = (v as { kind?: unknown }).kind;
  return k === 'number' || k === 'date' || k === 't' || k === 'list';
}

/** A script value as text segments; numbers and dates are formatted by the renderer. */
export function toSegments(v: unknown): Segment[] {
  v = unref(v);
  if (v === null || v === undefined || v === '') return [];
  if (typeof v === 'string') return [v];
  if (typeof v === 'number') return [{ kind: 'number', value: v }];
  if (typeof v === 'boolean') return [String(v)];
  if (v instanceof Date) return [{ kind: 'date', value: v.toISOString(), style: 'day' }];
  if (isSegmentObject(v)) return [v];
  if (Array.isArray(v) && v.every((x) => typeof x === 'string' || isSegmentObject(x))) return v as Segment[];
  throw new EvalError('this value cannot be shown as text');
}

/** Provided helpers (§5.5): `t` and `fmt.date` return segments the renderer formats. */
export const HELPER_IMPLS = {
  t(key: unknown, vars?: unknown): Segment {
    if (typeof key !== 'string') throw new EvalError('t() needs a key');
    const out: Record<string, Segment> = {};
    if (vars && typeof vars === 'object') {
      for (const [k, v] of Object.entries(vars as Record<string, unknown>)) {
        const segs = toSegments(v);
        out[k] = segs.length === 1 ? segs[0] : segs.map((s) => (typeof s === 'string' ? s : '')).join('');
      }
    }
    return { kind: 't', key, ...(Object.keys(out).length ? { vars: out } : {}) };
  },
  fmt: {
    date(d: unknown, style: unknown = 'day'): Segment {
      const date = d instanceof Date ? d : new Date(String(d));
      if (Number.isNaN(date.getTime())) throw new EvalError('fmt.date() needs a date');
      if (style !== 'day' && style !== 'weekday-day' && style !== 'time') throw new EvalError('unknown date style');
      return { kind: 'date', value: date.toISOString(), style };
    },
  },
};
