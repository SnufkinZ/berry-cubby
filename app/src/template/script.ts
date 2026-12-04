/**
 * Reads a room script: the names it gives its pages, the record types it
 * uses, and the stored form with the app's own first and last line
 * (docs/design_renderer.md §4.6). Used at build time, and to read what she
 * writes (docs/design_agent.md §4.5).
 */
import { parse } from '@babel/parser';

import { schema, type DataManifest, type TypeName } from '../data/schema.ts';
import { DATA_APIS, storedScript } from './storedScript.ts';

export class ScriptError extends Error {}

type Node = any;

export interface ReadScript {
  bindings: string[];
  body: string;
  /** Top-level `name = useState(name, [{…}])`: user records kept as room state. */
  collections: string[];
}

export function readScript(content: string): ReadScript & { program: Node } {
  let ast: Node;
  try {
    ast = parse(content, { sourceType: 'module' });
  } catch (e) {
    throw new ScriptError((e as Error).message);
  }
  const bindings: string[] = [];
  const collections: string[] = [];
  const replacements: { start: number; end: number }[] = [];
  for (const st of ast.program.body) {
    if (st.type === 'ImportDeclaration' || st.type.startsWith('Export')) throw new ScriptError('scripts cannot import or export');
    if (st.type === 'FunctionDeclaration') bindings.push(st.id.name);
    if (st.type === 'VariableDeclaration') {
      for (const d of st.declarations) {
        if (d.id.type !== 'Identifier') throw new ScriptError('top-level destructuring is not supported');
        bindings.push(d.id.name);
        const init = d.init;
        if (init?.callee?.name === 'useState' && init.arguments[1]?.type === 'ArrayExpression' &&
            init.arguments[1].elements.some((el: { type: string } | null) => el?.type === 'ObjectExpression')) {
          collections.push(d.id.name);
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
  return { bindings, body: body.trim(), collections, program: ast.program };
}

/** What she wrote, as the room stores it, with the record types it uses added to what the room has. */
export function herScript(written: string, has?: DataManifest, known: readonly TypeName[] = Object.keys(schema)): { script: string; data?: DataManifest } {
  const { bindings, body, program } = readScript(written);
  const names = new Set<string>();
  const strings = new Set<string>();
  (function walk(n: Node) {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'Identifier') names.add(n.name);
    if (n.type === 'StringLiteral') strings.add(n.value);
    if (n.type === 'TemplateElement') strings.add(n.value.cooked);
    for (const [key, v] of Object.entries(n)) if (v && typeof v === 'object' && key !== 'loc') walk(v);
  })(program.body);
  const used = DATA_APIS.some((a) => names.has(a)) ? known.filter((t) => strings.has(t)) : [];
  const add = (list: TypeName[] = [], more: TypeName[]) => [...new Set([...list, ...more])];
  const data: DataManifest = { read: add(has?.read, names.has('db') ? [] : used), write: add(has?.write, names.has('db') ? used : []) };
  return { script: storedScript({ bindings, body }), ...((has || used.length) && { data }) };
}
