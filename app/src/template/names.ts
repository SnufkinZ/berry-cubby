import type { Expr } from './ast.ts';

/** Every name an expression reads (for build-time checks). */
export function namesIn(e: Expr, out: Set<string> = new Set()): Set<string> {
  switch (e.t) {
    case 'id':
      out.add(e.n);
      break;
    case 'mem':
      namesIn(e.o, out);
      if (e.p.t !== 'lit') namesIn(e.p, out);
      break;
    case 'un':
      namesIn(e.a, out);
      break;
    case 'bin':
    case 'log':
      namesIn(e.l, out);
      namesIn(e.r, out);
      break;
    case 'cond':
      namesIn(e.c, out);
      namesIn(e.a, out);
      namesIn(e.b, out);
      break;
    case 'call':
      out.add(e.f.split('.')[0]);
      e.args.forEach((a) => namesIn(a, out));
      break;
    case 'arr':
      e.items.forEach((a) => namesIn(a, out));
      break;
    case 'obj':
      e.props.forEach((p) => namesIn(p.v, out));
      break;
    case 'tpl':
      e.exprs.forEach((a) => namesIn(a, out));
      break;
  }
  return out;
}
