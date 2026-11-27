import type { Expr, TreeNode } from './ast.ts';

export const SKY = '$sky';
export const CHROME = '$chrome';

function uses(e: Expr, name: string): boolean {
  switch (e.t) {
    case 'lit':
    case 'undef': return false;
    case 'id': return e.n === name;
    case 'mem': return uses(e.o, name) || uses(e.p, name);
    case 'un': return uses(e.a, name);
    case 'bin':
    case 'log': return uses(e.l, name) || uses(e.r, name);
    case 'cond': return uses(e.c, name) || uses(e.a, name) || uses(e.b, name);
    case 'call': return e.args.some(part => uses(part, name));
    case 'arr': return e.items.some(part => uses(part, name));
    case 'obj': return e.props.some(p => uses(p.v, name));
    case 'tpl': return e.exprs.some(part => uses(part, name));
  }
}

function pageUses(node: TreeNode, name: string): boolean {
  const expressions = [node.if, node.elseIf, node.for?.in, node.for?.key, node.model, ...Object.values(node.bind ?? {})];
  return expressions.some(e => e && uses(e, name)) ||
    (node.text?.some(p => typeof p !== 'string' && uses(p.e, name)) ?? false) ||
    (node.children?.some(child => pageUses(child, name)) ?? false);
}

export const pageUsesSky = (node: TreeNode) => pageUses(node, SKY);
export const pageUsesChrome = (node: TreeNode) => pageUses(node, CHROME);
