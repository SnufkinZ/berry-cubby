/**
 * Stored component tree with parsed expressions (docs/ui/design_renderer.md
 * §4.1, design_building_system Appendix B). Expressions are a restricted
 * syntax tree: the logic layer evaluates them and never parses text.
 */
import type { Cell, Json } from '../protocol/index.ts';

export type BinaryOp = '+' | '-' | '*' | '/' | '%' | '<' | '<=' | '>' | '>=' | '===' | '!==' | '==' | '!=';

export type Expr =
  | { t: 'lit'; v: string | number | boolean | null }
  | { t: 'undef' }
  | { t: 'id'; n: string }
  /** Property access; `p` is a literal for `a.b`. */
  | { t: 'mem'; o: Expr; p: Expr; opt?: boolean }
  | { t: 'un'; op: '!' | '-' | '+'; a: Expr }
  | { t: 'bin'; op: BinaryOp; l: Expr; r: Expr }
  | { t: 'log'; op: '&&' | '||' | '??'; l: Expr; r: Expr }
  | { t: 'cond'; c: Expr; a: Expr; b: Expr }
  /** Calls only a named script function or provided helper. */
  | { t: 'call'; f: string; args: Expr[] }
  | { t: 'arr'; items: Expr[] }
  | { t: 'obj'; props: { k: string; v: Expr }[] }
  | { t: 'tpl'; quasis: string[]; exprs: Expr[] };

/** `@event="fn"` (args null: called with the event value) or `@event="fn(a, $event)"`. */
export interface Handler {
  f: string;
  args: Expr[] | null;
}

/** Literal text or an interpolated expression. */
export type TextPart = string | { e: Expr };

export interface TreeNode {
  type: string;
  id: string;
  props?: Record<string, Json>;
  bind?: Record<string, Expr>;
  on?: Record<string, Handler>;
  /** v-model target: a name or a property path. */
  model?: Expr;
  text?: TextPart[];
  if?: Expr;
  elseIf?: Expr;
  else?: true;
  for?: { each: string; index?: string; in: Expr; key: Expr };
  cell?: Cell;
  children?: TreeNode[];
}

/** Names the template and scripts may use besides the script's own bindings. */
export const HELPERS = ['t', 'fmt'] as const;
/** Inside a page, the page instance's params (docs/ui/design_navigation.md §4.3). */
export const PAGE_PARAMS = 'params';
/** APIs a script receives besides the helpers (not callable from templates). */
export const SCRIPT_APIS = ['useState', 'computed', 'watch', 'room'] as const;
/** The page of a template without `<page>` elements. */
export const MAIN_PAGE = 'main';
/** Inside a handler, the value the component reported. */
export const EVENT_VALUE = '$event';
