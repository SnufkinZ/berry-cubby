/**
 * Parses template expressions into the restricted syntax tree
 * (docs/ui/design_renderer.md §4.1). An expression is accepted only if every
 * syntax node belongs to the subset: literals, names, property access,
 * arithmetic, comparison, logic, the conditional operator, array and object
 * literals, template strings, and calls to named functions. No assignment, no
 * statements, no function literals. Build time only.
 */
import { parseExpression } from '@babel/parser';

import type { BinaryOp, Expr, Handler } from './ast.ts';

const BINARY = new Set(['+', '-', '*', '/', '%', '<', '<=', '>', '>=', '===', '!==', '==', '!=']);
const UNARY = new Set(['!', '-', '+']);
const LOGICAL = new Set(['&&', '||', '??']);
/** Helper objects whose methods may be called (`fmt.date(d)`). */
const HELPER_OBJECTS = new Set(['fmt']);
/** Never readable, so no expression can reach constructors or prototypes. */
export const FORBIDDEN_PROPERTIES = new Set(['__proto__', 'constructor', 'prototype']);

export class ExpressionError extends Error {}

// Babel's node types are wide; the walk reads only the fields it checks.
type BabelNode = { type: string; [k: string]: any };

function convert(n: BabelNode, src: string): Expr {
  const fail = (what: string): never => {
    throw new ExpressionError(`${what} is not allowed in a template expression: ${src}`);
  };
  switch (n.type) {
    case 'StringLiteral':
    case 'NumericLiteral':
    case 'BooleanLiteral':
      return { t: 'lit', v: n.value };
    case 'NullLiteral':
      return { t: 'lit', v: null };
    case 'Identifier':
      return n.name === 'undefined' ? { t: 'undef' } : { t: 'id', n: n.name };
    case 'MemberExpression':
    case 'OptionalMemberExpression': {
      const p: Expr = n.computed ? convert(n.property, src) : { t: 'lit', v: n.property.name };
      if (p.t === 'lit' && typeof p.v === 'string' && FORBIDDEN_PROPERTIES.has(p.v)) fail(`Property "${p.v}"`);
      if (n.property.type === 'PrivateName') fail('A private name');
      return { t: 'mem', o: convert(n.object, src), p, ...(n.optional ? { opt: true } : {}) };
    }
    case 'UnaryExpression':
      if (!UNARY.has(n.operator)) fail(`Operator "${n.operator}"`);
      return { t: 'un', op: n.operator, a: convert(n.argument, src) };
    case 'BinaryExpression':
      if (!BINARY.has(n.operator)) fail(`Operator "${n.operator}"`);
      return { t: 'bin', op: n.operator as BinaryOp, l: convert(n.left, src), r: convert(n.right, src) };
    case 'LogicalExpression':
      if (!LOGICAL.has(n.operator)) fail(`Operator "${n.operator}"`);
      return { t: 'log', op: n.operator, l: convert(n.left, src), r: convert(n.right, src) };
    case 'ConditionalExpression':
      return { t: 'cond', c: convert(n.test, src), a: convert(n.consequent, src), b: convert(n.alternate, src) };
    case 'CallExpression':
    case 'OptionalCallExpression': {
      const c = n.callee;
      let f: string | null = null;
      if (c.type === 'Identifier') f = c.name;
      else if (
        c.type === 'MemberExpression' &&
        !c.computed &&
        c.object.type === 'Identifier' &&
        HELPER_OBJECTS.has(c.object.name) &&
        c.property.type === 'Identifier'
      )
        f = `${c.object.name}.${c.property.name}`;
      if (!f) fail('Calling anything but a named function');
      for (const a of n.arguments) if (a.type === 'SpreadElement') fail('Spread');
      return { t: 'call', f: f as string, args: n.arguments.map((a: BabelNode) => convert(a, src)) };
    }
    case 'ArrayExpression':
      return {
        t: 'arr',
        items: n.elements.map((e: BabelNode | null) => {
          if (!e || e.type === 'SpreadElement') fail('A hole or spread in an array');
          return convert(e as BabelNode, src);
        }),
      };
    case 'ObjectExpression':
      return {
        t: 'obj',
        props: n.properties.map((p: BabelNode) => {
          if (p.type !== 'ObjectProperty' || p.computed) fail('This object member');
          const k = p.key.type === 'Identifier' ? p.key.name : p.key.type === 'StringLiteral' ? p.key.value : fail('This key');
          if (FORBIDDEN_PROPERTIES.has(k)) fail(`Key "${k}"`);
          return { k, v: convert(p.value, src) };
        }),
      };
    case 'TemplateLiteral':
      return {
        t: 'tpl',
        quasis: n.quasis.map((q: BabelNode) => q.value.cooked as string),
        exprs: n.expressions.map((e: BabelNode) => convert(e, src)),
      };
    default:
      return fail(n.type);
  }
}

export function parseExpr(src: string): Expr {
  let node: BabelNode;
  try {
    node = parseExpression(src, { errorRecovery: false }) as unknown as BabelNode;
  } catch (e) {
    throw new ExpressionError(`Cannot parse expression "${src}": ${(e as Error).message}`);
  }
  return convert(node, src);
}

/** `fn`, `fn(args)`; anything else is rejected. */
export function parseHandler(src: string): Handler {
  const e = parseExpr(src);
  if (e.t === 'id') return { f: e.n, args: null };
  if (e.t === 'call') return { f: e.f, args: e.args };
  throw new ExpressionError(`A handler must name a function or call one: ${src}`);
}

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
