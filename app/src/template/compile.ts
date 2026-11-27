/**
 * Compiles a bundled room source (`*.room`: `<template>` + `<script setup>`)
 * into a component tree with parsed expressions and a `setup` function body
 * (docs/ui/design_renderer.md §4.6). Build time only: the app contains no
 * template or expression parser. Unknown tags, unknown props, invalid static
 * values, unknown names and a `v-for` without `:key` fail the build.
 */
import { parse as parseScript } from '@babel/parser';
import { createHash } from 'node:crypto';
import { canonical } from '../protocol/canonical.ts';
import { parse as parseSfc } from '@vue/compiler-sfc';

import type { Cell, Json } from '../protocol/index.ts';
import { narrowestColumn } from '../blocks/grid.ts';
import type { RoomBlueprint } from '../engine/types.ts';
import type { Art } from '../blocks/types.ts';
import type { ElementNode } from '@vue/compiler-dom';
import { customArt, literalArt } from './literalArt.ts';
import { checkValue, BLOCK_VOCABULARY, CANVAS_COLUMNS, VOCABULARY, type ComponentSpec, type PropSpec } from '../render/vocabulary.ts';
import { EVENT_VALUE, HELPERS, MAIN_PAGE, PAGE_PARAMS, SCRIPT_APIS, type Expr, type TextPart, type TreeNode } from './ast.ts';
import { ExpressionError, namesIn, parseExpr, parseHandler } from './expr.ts';
import type { DataManifest } from '../data/schema.ts';
import { CHROME, SKY } from './skyBindings.ts';
import { checkManifest } from '../data/permissions.ts';

export class CompileError extends Error {}

export interface CompiledPage {
  name: string;
  tree: TreeNode;
}

export interface CompiledSource {
  blocks?: true;
  arts?: Record<string, string>;
  artObjects?: Record<string, Art>;
  data?: DataManifest;
  id: string;
  /** In template order; the first is the root page. */
  pages: CompiledPage[];
  /** Names the script declares at the top level (returned by `setup`). */
  bindings: string[];
  /** The script body with `defineProps(...)` replaced by `__props`. */
  setupBody: string;
}

// Vue compiler node kinds (compiler-core NodeTypes).
const ELEMENT = 1;
const TEXT = 2;
const COMMENT = 3;
const INTERPOLATION = 5;
const ATTRIBUTE = 6;
const DIRECTIVE = 7;

type VNode = { type: number; [k: string]: any };

const FOR_RE = /^\s*(?:\(\s*([A-Za-z_$][\w$]*)\s*(?:,\s*([A-Za-z_$][\w$]*)\s*)?\)|([A-Za-z_$][\w$]*))\s+(?:in|of)\s+([\s\S]+)$/;
const CELL_KEYS = ['x', 'y', 'w', 'h'] as const;
const PAGE_NAME_RE = /^[a-z][a-z0-9-]{0,39}$/;

function staticValue(spec: PropSpec, raw: string | undefined, where: string): Json {
  let v: Json;
  switch (spec.type.kind) {
    case 'number':
      v = Number(raw);
      break;
    case 'boolean':
      v = raw === undefined || raw === '' || raw === 'true' ? true : raw === 'false' ? false : (raw as string);
      break;
    default:
      v = raw ?? '';
  }
  const r = checkValue(spec.type, v);
  if (!r.ok) throw new CompileError(`${where}: ${r.reason}, got "${raw}"`);
  return v;
}

function parseScriptBlock(content: string, file: string): { bindings: string[]; body: string } {
  let ast: any;
  try {
    ast = parseScript(content, { sourceType: 'module' });
  } catch (e) {
    throw new CompileError(`${file}: script: ${(e as Error).message}`);
  }
  const bindings: string[] = [];
  const replacements: { start: number; end: number }[] = [];
  for (const st of ast.program.body) {
    if (st.type === 'ImportDeclaration' || st.type.startsWith('Export')) {
      throw new CompileError(`${file}: scripts cannot import or export`);
    }
    if (st.type === 'FunctionDeclaration') bindings.push(st.id.name);
    if (st.type === 'VariableDeclaration') {
      for (const d of st.declarations) {
        if (d.id.type !== 'Identifier') throw new CompileError(`${file}: top-level destructuring is not supported`);
        bindings.push(d.id.name);
        const init = d.init;
        if (init?.callee?.name === 'useState' && init.arguments[1]?.type === 'ArrayExpression' &&
            init.arguments[1].elements.some((el: { type: string } | null) => el?.type === 'ObjectExpression')) {
          console.warn(file + ': ' + d.id.name + ' looks like a record collection. Store user records in db.');
        }
        if (init?.type === 'CallExpression' && init.callee.type === 'Identifier' && init.callee.name === 'defineProps') {
          replacements.push({ start: init.start, end: init.end });
        }
      }
    }
  }
  let body = content;
  for (const r of replacements.sort((a, b) => b.start - a.start)) {
    body = body.slice(0, r.start) + '__props' + body.slice(r.end);
  }
  return { bindings, body: body.trim() };
}

class TreeBuilder {
  private ids = new Set<string>();
  private counter = 0;
  private file: string;
  private known: Set<string>;
  // No parameter properties: Node's type stripping loads this file at build time.
  private arts?: Record<string, string>;
  constructor(file: string, known: Set<string>, arts?: Record<string, string>) {
    this.arts = arts;
    this.file = file;
    this.known = known;
  }

  private err(msg: string): never {
    throw new CompileError(`${this.file}: ${msg}`);
  }

  private expr(src: string, scope: Set<string>, where: string, allowEvent = false): Expr {
    let e: Expr;
    try {
      e = parseExpr(src);
    } catch (x) {
      if (x instanceof ExpressionError) this.err(`${where}: ${x.message}`);
      throw x;
    }
    this.checkNames(namesIn(e), scope, where, allowEvent);
    return e;
  }

  private checkNames(names: Set<string>, scope: Set<string>, where: string, allowEvent: boolean) {
    for (const n of names) {
      if (allowEvent && n === EVENT_VALUE) continue;
      if ((n === SKY || n === CHROME) && (!this.arts || allowEvent)) this.err(`${where}: ${n} is for block page bindings`);
      if (!scope.has(n) && !this.known.has(n)) this.err(`${where}: unknown name "${n}"`);
    }
  }

  private nextId(explicit: string | undefined): string {
    const id = explicit ?? `n${++this.counter}`;
    if (this.ids.has(id)) this.err(`duplicate id "${id}"`);
    this.ids.add(id);
    return id;
  }

  element(el: VNode, scope: Set<string>, parentType: string | null): TreeNode {
    const vocabulary = this.arts ? BLOCK_VOCABULARY : VOCABULARY;
    const spec: ComponentSpec | undefined = Object.hasOwn(vocabulary, el.tag) ? vocabulary[el.tag] : undefined;
    if (!spec) this.err(`<${el.tag}> is not a component. Available: ${Object.keys(vocabulary).join(', ')}`);
    const where = `<${el.tag}>`;
    if (el.tag === 'page' && parentType !== null) this.err('<page> is only allowed at the top level of the template');
    const idAttr = el.props.find((p: VNode) => p.type === ATTRIBUTE && p.name === 'id');
    const node: TreeNode = { type: el.tag, id: this.nextId(idAttr?.value?.content) };

    // v-for first: its names are in scope for everything else on the element.
    let inner = scope;
    const forDir = el.props.find((p: VNode) => p.type === DIRECTIVE && p.name === 'for');
    if (forDir) {
      const m = FOR_RE.exec(forDir.exp?.content ?? '');
      if (!m) this.err(`${where}: v-for must look like "item in list" or "(item, index) in list"`);
      const each = (m[1] ?? m[3]) as string;
      const index = m[2];
      const inExpr = this.expr(m[4], scope, `${where} v-for`);
      inner = new Set([...scope, each, ...(index ? [index] : [])]);
      const keyDir = el.props.find((p: VNode) => p.type === DIRECTIVE && p.name === 'bind' && p.arg?.content === 'key');
      if (!keyDir) this.err(`${where}: v-for needs :key`);
      node.for = { each, ...(index ? { index } : {}), in: inExpr, key: this.expr(keyDir.exp.content, inner, `${where} :key`) };
    }

    const cell: Partial<Cell> = {};
    for (const p of el.props as VNode[]) {
      if (p.type === ATTRIBUTE) {
        if (p.name === 'id') continue;
        if (this.arts && p.name === 'anchor') {
          const anchor = p.value?.content;
          if (parentType !== 'canvas' || !['start', 'center', 'end'].includes(anchor)) this.err(where + ': invalid canvas anchor');
          cell.anchor = anchor;
          continue;
        }
        if (p.name === 'y-from') {
          const from = p.value?.content;
          if (!this.arts || parentType !== 'canvas' || (from !== 'page' && from !== 'chrome'))
            this.err(where + ': y-from must be page or chrome on a block canvas child');
          cell.from = from;
          continue;
        }
        if (p.name === 'clear' && (!this.arts || el.tag !== 'page' || p.value?.content !== 'chrome'))
          this.err(where + ': clear must be chrome on a block page');
        if ((CELL_KEYS as readonly string[]).includes(p.name)) {
          if (parentType !== 'canvas') this.err(`${where}: ${p.name} is only for children of <canvas>`);
          const v = Number(p.value?.content);
          if (!Number.isSafeInteger(v) || (v < 0 && !(this.arts && p.name === 'x'))) this.err(`${where}: ${p.name} must be a whole number of cells`);
          cell[p.name as typeof CELL_KEYS[number]] = v;
          continue;
        }
        const ps = spec.props[p.name];
        if (!ps) this.err(`${where} has no prop "${p.name}". Available: ${Object.keys(spec.props).join(', ') || 'none'}`);
        const value = staticValue(ps, p.value?.content, where + ' ' + p.name);
        if (this.arts && (p.name === 'art' || p.name === 'skin') && !Object.hasOwn(this.arts, String(value))) this.err(where + ': unknown art ' + value);
        if (this.arts && ['gap', 'padding', 'max-lines'].includes(p.name) && !Number.isSafeInteger(value)) this.err(where + ': ' + p.name + ' must be a whole number');
        (node.props ??= {})[p.name === 'art-value' ? 'artValue' : p.name] = value;
        continue;
      }
      if (p.type !== DIRECTIVE) continue;
      switch (p.name) {
        case 'for':
          break;
        case 'bind': {
          const arg = p.arg?.content;
          if (arg === 'key') {
            if (!forDir) this.err(`${where}: :key is only used with v-for`);
            break;
          }
          if (arg === 'y-from' || arg === 'clear') this.err(`${where}: ${arg} must be literal`);
          if (this.arts && arg === 'follow') this.err(`${where}: follow names a node id literally`);
          if (!arg || !spec.props[arg]) this.err(`${where} has no prop "${arg}"`);
          (node.bind ??= {})[arg === 'art-value' ? 'artValue' : arg] = this.expr(p.exp?.content ?? '', inner, `${where} :${arg}`);
          break;
        }
        case 'on': {
          const ev = p.arg?.content;
          if (!ev || !spec.events.includes(ev)) {
            this.err(`${where} has no event "${ev}". Available: ${spec.events.join(', ') || 'none'}`);
          }
          let h;
          try {
            h = parseHandler(p.exp?.content ?? '');
          } catch (x) {
            this.err(`${where} @${ev}: ${(x as Error).message}`);
          }
          this.checkNames(new Set([h.f.split('.')[0], ...(h.args ?? []).flatMap((a) => [...namesIn(a)])]), inner, `${where} @${ev}`, true);
          (node.on ??= {})[ev] = h;
          break;
        }
        case 'model': {
          if (el.tag !== 'input') this.err(`${where}: v-model is only for <input>`);
          const e = this.expr(p.exp?.content ?? '', inner, `${where} v-model`);
          for (const name of [SKY, CHROME]) if (namesIn(e).has(name)) this.err(`${where}: ${name} is read-only`);
          if (e.t !== 'id' && e.t !== 'mem') this.err(`${where}: v-model must name a value`);
          node.model = e;
          break;
        }
        case 'if':
          node.if = this.expr(p.exp?.content ?? '', inner, `${where} v-if`);
          break;
        case 'else-if':
          node.elseIf = this.expr(p.exp?.content ?? '', inner, `${where} v-else-if`);
          break;
        case 'else':
          node.else = true;
          break;
        default:
          this.err(`${where}: v-${p.name} is not supported`);
      }
    }

    if (parentType === 'canvas') {
      if (CELL_KEYS.some(k => cell[k] === undefined)) this.err(`${where}: a child of <canvas> needs x, y, w and h`);
      const c = cell as Cell;
      const width = this.arts ? narrowestColumn() : CANVAS_COLUMNS;
      let left = c.x;
      if (c.anchor === 'center') left += Math.floor((width - c.w) / 2);
      if (c.anchor === 'end') left = width - c.w - c.x;
      if (c.w < 1 || c.h < 1 || left < 0 || left + c.w > width) this.err(where + ': the cell box must fit in ' + width + ' columns');
      node.cell = c;
    }

    for (const [name, ps] of Object.entries(spec.props)) {
      const given = node.props?.[name] !== undefined || node.bind?.[name] !== undefined || (name === 'value' && node.model);
      if (ps.required && !given) this.err(`${where} needs "${name}"`);
    }

    this.children(el, node, spec, inner);
    return node;
  }

  private children(el: VNode, node: TreeNode, spec: ComponentSpec, scope: Set<string>) {
    const kids = (el.children as VNode[]).filter((c) => c.type !== COMMENT);
    const elements = kids.filter((c) => c.type === ELEMENT);
    const texts = kids.filter((c) => c.type === TEXT || c.type === INTERPOLATION);
    const where = `<${el.tag}>`;
    if (elements.length && texts.some((c) => c.type === INTERPOLATION || c.content.trim())) {
      this.err(`${where}: put text inside a <text> instead of next to other components`);
    }
    if (elements.length) {
      if (!spec.container) this.err(`${where} cannot contain other components`);
      node.children = this.siblings(elements, scope, el.tag);
      return;
    }
    if (!texts.length) return;
    if (!spec.hasText) this.err(`${where} has no text content; use its props`);
    const parts: TextPart[] = [];
    for (const c of texts) {
      if (c.type === TEXT) parts.push(c.content.replace(/\s+/g, ' '));
      else parts.push({ e: this.expr(c.content.content, scope, `${where} {{ }}`) });
    }
    if (typeof parts[0] === 'string') parts[0] = parts[0].trimStart();
    const last = parts.length - 1;
    if (typeof parts[last] === 'string') parts[last] = (parts[last] as string).trimEnd();
    node.text = parts.filter((p) => p !== '');
  }

  private siblings(elements: VNode[], scope: Set<string>, parentType: string): TreeNode[] {
    const out: TreeNode[] = [];
    for (const el of elements) {
      const n = this.element(el, scope, parentType);
      if (n.elseIf !== undefined || n.else) {
        const prev = out[out.length - 1];
        if (!prev || (prev.if === undefined && prev.elseIf === undefined)) {
          this.err(`<${n.type}>: v-else and v-else-if must follow v-if or v-else-if`);
        }
      }
      out.push(n);
    }
    return out;
  }
}

export function compileRoom(source: string, id: string, file = `${id}.room`): CompiledSource {
  const { descriptor, errors } = parseSfc(source, { filename: file });
  if (errors.length) throw new CompileError(`${file}: ${errors.map((e) => (e as Error).message).join('; ')}`);
  const tpl = descriptor.template;
  if (!tpl?.ast) throw new CompileError(`${file}: missing <template>`);
  const script = descriptor.scriptSetup;
  const manifests = descriptor.customBlocks.filter(b => b.type === 'data');
  if (manifests.length > 1) throw new CompileError(file + ': duplicate data manifest');
  const manifest = manifests.length ? { data: checkManifest(JSON.parse(manifests[0].content)) } : {};
  if (descriptor.script) throw new CompileError(`${file}: use <script setup> only`);
  const { bindings, body } = script ? parseScriptBlock(script.content, file) : { bindings: [], body: '' };

  const blocks = Object.hasOwn(tpl.attrs,'blocks');
  if (blocks && ![true,''].includes(tpl.attrs.blocks)) throw new CompileError(file + ': use <template blocks>');
  const custom = descriptor.customBlocks.filter(b => b.type === 'art');
  if (!blocks && custom.length) throw new CompileError(file + ': art requires <template blocks>');
  const arts: Record<string, string> = Object.create(null);
  const artObjects: Record<string, Art> = Object.create(null);
  let roots = (tpl.ast.children as VNode[]).filter((c) => c.type === ELEMENT);
  if (blocks) {
    try {
      const definitions = [
        ...custom.map(b => customArt(b.attrs, b.content)),
        ...roots.filter(r => r.tag === 'art').map(r => literalArt(r as ElementNode)),
      ];
      for (const [name, art] of definitions) {
        if (Object.hasOwn(arts, name)) throw Error('Duplicate art ' + name);
        const ref = createHash('sha256').update(canonical(art)).digest('hex');
        arts[name] = ref;
        artObjects[ref] = art;
      }
    } catch (error) { throw new CompileError(file + ': ' + (error as Error).message); }
    roots = roots.filter(r => r.tag !== 'art');
  }
  const artFields = blocks ? { blocks: true as const, arts, artObjects } : {};
  const strayText = (tpl.ast.children as VNode[]).some((c) => (c.type === TEXT && c.content.trim()) || c.type === INTERPOLATION);
  if (strayText) throw new CompileError(`${file}: text must be inside a component`);
  const builder = new TreeBuilder(file, new Set([...bindings, ...HELPERS]), blocks ? arts : undefined);
  const scope = new Set([PAGE_PARAMS, ...(blocks ? [SKY, CHROME] : [])]);
  const checkRoot = (tree: TreeNode, what: string) => {
    if (blocks) {
      const nodes: TreeNode[] = [tree];
      const ids = new Set<string>();
      for (const node of nodes) {
        ids.add(node.id);
        if (node.children) nodes.push(...node.children);
      }
      for (const node of nodes) {
        if (typeof node.props?.follow === 'string' && !ids.has(node.props.follow)) {
          throw new CompileError(`${file}: "${node.id}" follows unknown node "${node.props.follow}" on its page`);
        }
      }
    }
    if (tree.for || tree.if !== undefined) throw new CompileError(`${file}: ${what} cannot use v-if or v-for`);
  };

  if (!roots.some((r) => r.tag === 'page')) {
    if (roots.length !== 1) throw new CompileError(`${file}: the template needs exactly one root component, or only <page> elements`);
    const tree = builder.element(roots[0], scope, null);
    checkRoot(tree, 'the root');
    return { id, ...manifest, ...artFields, pages: [{ name: MAIN_PAGE, tree }], bindings, setupBody: body };
  }

  // docs/ui/design_navigation.md §4.4: only <page name="…"> at the top level.
  const pages: CompiledPage[] = [];
  for (const el of roots) {
    if (el.tag !== 'page') throw new CompileError(`${file}: <${el.tag}> must be inside a <page> when the template has pages`);
    const nameAttr = (el.props as VNode[]).find((p) => p.type === ATTRIBUTE && p.name === 'name');
    const name = nameAttr?.value?.content;
    if (!name || !PAGE_NAME_RE.test(name)) {
      throw new CompileError(`${file}: <page> needs a name of lowercase letters, digits and dashes, got "${name ?? ''}"`);
    }
    if (pages.some((p) => p.name === name)) throw new CompileError(`${file}: two pages are named "${name}"`);
    const tree = builder.element({ ...el, props: (el.props as VNode[]).filter((p) => p !== nameAttr) }, scope, null);
    checkRoot(tree, `<page name="${name}">`);
    pages.push({ name, tree });
  }
  return { id, ...manifest, ...artFields, pages, bindings, setupBody: body };
}

export function buildBlueprint(c: CompiledSource): RoomBlueprint {
  const sockets = ['db', 'useQuery', 'useRecord'].filter(name => new RegExp('\\b' + name + '\\b').test(c.setupBody) && !c.bindings.includes(name));
  const script = [`const { ${[...SCRIPT_APIS, ...sockets, ...HELPERS].join(', ')} } = __api;`, c.setupBody,
    `return { ${c.bindings.join(', ')} };`].join('\n');
  const content = { format: 1 as const, id: c.id, pages: c.pages, script, ...(c.data && { data: c.data }), arts: c.arts ?? {}, ...(c.blocks && { blocks: c.blocks }) };
  const hash = createHash('sha256').update(canonical(content)).digest('hex');
  return { ...content, hash, ...(c.blocks && { artObjects: c.artObjects }) };
}

/** Emit the installable blueprint, keeping legacy generated modules byte-stable. */
export function emitModule(c: CompiledSource, sourcePath: string, typesPath = '../../../engine/types'): string {
  const type = c.blocks ? 'RoomBlueprint' : 'RoomPackage';
  const blueprint = buildBlueprint(c);
  return [
    `// Generated from ${sourcePath} by app/scripts/compile-rooms.mjs; do not edit.`,
    `import type { ${type} } from '${typesPath}';`,
    `export const room: ${type} = ${JSON.stringify(blueprint)};`,
    '',
  ].join('\n');
}
