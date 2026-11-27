import type { Expr, TreeNode } from './ast.ts';

export const SKY = '$sky';

function usesSky(e: Expr): boolean {
  switch (e.t) {
    case 'lit':
    case 'undef': return false;
    case 'id': return e.n === SKY;
    case 'mem': return usesSky(e.o) || usesSky(e.p);
    case 'un': return usesSky(e.a);
    case 'bin':
    case 'log': return usesSky(e.l) || usesSky(e.r);
    case 'cond': return usesSky(e.c) || usesSky(e.a) || usesSky(e.b);
    case 'call': return e.args.some(usesSky);
    case 'arr': return e.items.some(usesSky);
    case 'obj': return e.props.some(p => usesSky(p.v));
    case 'tpl': return e.exprs.some(usesSky);
  }
}

export function pageUsesSky(node: TreeNode): boolean {
  return [node.if, node.elseIf, node.for?.in, node.for?.key, node.model].some(e => e && usesSky(e)) ||
    Object.values(node.bind ?? {}).some(usesSky) ||
    (node.text?.some(p => typeof p !== 'string' && usesSky(p.e)) ?? false) ||
    (node.children?.some(pageUsesSky) ?? false);
}
