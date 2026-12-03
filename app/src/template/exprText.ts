/** An expression as template text: `parseExpr(exprText(e))` gives `e` back. */
import type { Expr, Handler } from './ast.ts';

const RANK: Record<string, number> = {
  '??': 1, '||': 2, '&&': 3, '==': 4, '!=': 4, '===': 4, '!==': 4, '<': 5, '<=': 5, '>': 5, '>=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7,
};
const NAME = /^[A-Za-z_$][\w$]*$/;
const string = (s: string) => `'${JSON.stringify(s).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;

function rank(e: Expr): number {
  if (e.t === 'cond') return 0;
  if (e.t === 'bin' || e.t === 'log') return RANK[e.op];
  if (e.t === 'un') return 8;
  return 9;
}

export function exprText(e: Expr): string {
  const within = (x: Expr, least: number) => (rank(x) < least ? `(${exprText(x)})` : exprText(x));
  /** `??` may not be mixed with `||` and `&&` without parentheses. */
  const mixed = (x: Expr) => e.t === 'log' && x.t === 'log' && (e.op === '??') !== (x.op === '??');
  switch (e.t) {
    case 'lit': return typeof e.v === 'string' ? string(e.v) : String(e.v);
    case 'undef': return 'undefined';
    case 'id': return e.n;
    case 'mem': {
      const name = e.p.t === 'lit' && typeof e.p.v === 'string' && NAME.test(e.p.v) ? e.p.v : null;
      const of = e.o.t === 'obj' || (e.o.t === 'lit' && typeof e.o.v === 'number') ? `(${exprText(e.o)})` : within(e.o, 9);
      if (name !== null) return `${of}${e.opt ? '?.' : '.'}${name}`;
      return `${of}${e.opt ? '?.' : ''}[${exprText(e.p)}]`;
    }
    // A space keeps `- -a` from reading as `--a`.
    case 'un': return e.op + (e.a.t === 'un' && e.a.op === e.op && e.op !== '!' ? ' ' : '') + within(e.a, 8);
    case 'bin':
    case 'log': {
      const r = RANK[e.op];
      const left = mixed(e.l) ? `(${exprText(e.l)})` : within(e.l, r);
      const right = mixed(e.r) ? `(${exprText(e.r)})` : within(e.r, r + 1);
      return `${left} ${e.op} ${right}`;
    }
    case 'cond': return `${within(e.c, 1)} ? ${exprText(e.a)} : ${exprText(e.b)}`;
    case 'call': return `${e.f}(${e.args.map(exprText).join(', ')})`;
    case 'arr': return `[${e.items.map(exprText).join(', ')}]`;
    case 'obj': return `{${e.props.map((p) => `${NAME.test(p.k) ? p.k : string(p.k)}: ${exprText(p.v)}`).join(', ')}}`;
    case 'tpl': return '`' + e.quasis.map((q, i) => q.replace(/[\\`]|\$\{/g, '\\$&') + (i < e.exprs.length ? '${' + exprText(e.exprs[i]) + '}' : '')).join('') + '`';
  }
}

export const handlerText = (h: Handler) => (h.args === null ? h.f : `${h.f}(${h.args.map(exprText).join(', ')})`);
