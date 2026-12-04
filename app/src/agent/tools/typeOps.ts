/**
 * Reads her type ops in `room.change` (data layer §4.1.1, design_agent §4.5):
 * `type.put` (add, or with `replace` change, rename fields, hide and remove
 * them, optionally with `convert`), `type.rename` and `type.remove`. Gives
 * fields and types their permanent ids, and binds the room to the types its
 * code uses.
 */
import type { Catalog } from '../../data/catalog';
import { isBuiltIn, specOfDef } from '../../data/catalog';
import { addsOnly, BUILT_IN_DEFS, checkTypeSpec, specsOf, type Bindings, type FieldDef, type TypeDef, type TypeSpec } from '../../data/schema';
import { baseOf } from '../../data/structures';
import type { DataManifest, RoomTypes } from '../../protocol/persistence';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const canon = (v: unknown) => JSON.stringify(v);
const num = (id: string) => Number(/^[tf](\d+)$/.exec(id)?.[1] ?? 0);
/** A convert function she gave, to try on the records before the change. */
export interface Convert { name: string; id: string; from: TypeDef; to: TypeDef; source: string }

export function typeOps(cat: Catalog, binding: RoomTypes | undefined) {
  const pend: Bindings = {};
  const gone = new Set<string>();
  const based = new Set<string>();
  const put = new Set<string>();
  const converts: Convert[] = [];
  let lastType = Math.max(0, ...cat.usedIds());
  const view = (): Bindings => {
    const out: Bindings = { ...cat.current() };
    for (const name of gone) delete out[name];
    for (const [name, def] of Object.entries(pend)) {
      for (const [other, d] of Object.entries(out)) if (d.id === def.id && other !== name) delete out[other];
      out[name] = def;
    }
    return out;
  };
  const now = (name: string): TypeDef | undefined => view()[name];
  const specs = () => specsOf(view(), true);
  /** Her spec, by names, as fields with ids; `of` a type id. */
  const withIds = (spec: TypeSpec, idOf: (key: string) => string): Record<string, FieldDef> => {
    const v = view();
    return Object.fromEntries(Object.entries(spec).map(([key, f]) => [key, { ...f, ...(f.of !== undefined && { of: v[f.of]?.id ?? f.of }), id: idOf(key) }]));
  };
  const change = (name: string, def: TypeDef, extra: Obj = {}): Obj => {
    const first = !based.has(def.id);
    based.add(def.id);
    put.add(name);
    pend[name] = def;
    gone.delete(name);
    return { op: 'type.put', name, type: def, change: true, ...(first && { base: baseOf(cat.def(def.id)) }), ...extra };
  };

  return {
    converts,
    /** Type names her code may use now. */
    known: () => Object.keys(view()),
    read(op: Obj, fail: (problem: string) => void): Obj[] {
      const name = String(op.name);
      if (op.op === 'type.remove') {
        const def = now(name);
        if (!def) return (fail(`there is no type ${name}`), []);
        if (isBuiltIn(def.id)) return (fail(`type ${name} is built in; it cannot be removed`), []);
        delete pend[name];
        gone.add(name);
        return [{ op: 'type.drop', name, id: def.id, remove: true }];
      }
      if (op.op === 'type.rename') {
        const def = now(name), to = String(op.to);
        if (!def) return (fail(`there is no type ${name}`), []);
        if (isBuiltIn(def.id)) return (fail(`type ${name} is built in; it keeps its name`), []);
        if (now(to)) return (fail(`a type named ${to} exists`), []);
        const problem = checkTypeSpec(to, specOfDef(view(), def), t => specs()[t]);
        if (problem) return (fail(problem), []);
        delete pend[name];
        gone.add(name);
        return [{ op: 'type.drop', name }, change(to, def)];
      }
      const keys = Object.keys(op).filter(k => !['op', 'name', 'fields', 'replace', 'rename', 'convert', 'failed'].includes(k));
      if (keys.length) return (fail(`type.put takes name, fields, replace, rename, convert and failed, not ${keys.join(', ')}`), []);
      const spec = op.fields as TypeSpec;
      const old = now(name);
      const problem = checkTypeSpec(name, spec, t => (t === name ? spec : specs()[t]));
      if (problem) return (fail(problem), []);
      if (op.failed !== undefined && op.failed !== 'keep') return (fail(`failed is 'keep' or absent`), []);
      if (op.convert !== undefined && (typeof op.convert !== 'string' || !op.convert.trim())) return (fail('convert is the source of a function (record) => record'), []);
      const extra: Obj = op.failed ? { failed: 'keep' } : {};
      if (!op.replace) {
        if (op.rename !== undefined || op.convert !== undefined) return (fail('rename and convert go with replace: true'), []);
        const was = old && specOfDef(view(), old);
        const adds = addsOnly(name, was, spec);
        if (adds) return (fail(adds), []);
        const def: TypeDef = old ? { ...old, fields: { ...old.fields } } : { id: 't' + ++lastType, fields: {}, seq: 0 };
        let seq = def.seq ?? Math.max(0, ...Object.values(def.fields).map(f => num(f.id)));
        const fresh = withIds(Object.fromEntries(Object.entries(spec).filter(([key]) => !Object.hasOwn(def.fields, key))), () => 'f' + ++seq);
        if (!Object.keys(fresh).length && old) return [];
        return [change(name, { ...def, fields: { ...def.fields, ...fresh }, seq }, extra)];
      }
      if (!old) return (fail(`there is no type ${name} to replace; leave replace out to make it`), []);
      const rename = op.rename ?? {};
      if (!isObj(rename) || Object.entries(rename).some(([from, to]) => !Object.hasOwn(old.fields, from) || typeof to !== 'string' || !Object.hasOwn(spec, to)))
        return (fail(`rename maps fields of ${name} now to names in fields`), []);
      const from = new Map(Object.entries(rename as Record<string, string>).map(([a, b]) => [b, a]));
      const renamedAway = new Set(Object.keys(rename));
      let seq = old.seq ?? Math.max(0, ...Object.values(old.fields).map(f => num(f.id)));
      const fields = withIds(spec, key => {
        const was = from.get(key) ?? (Object.hasOwn(old.fields, key) && !renamedAway.has(key) ? key : undefined);
        return was ? old.fields[was].id : 'f' + ++seq;
      });
      if (isBuiltIn(old.id))
        for (const [key, f] of Object.entries(BUILT_IN_DEFS[old.id].fields)) {
          const mine = fields[key];
          if (!mine || mine.id !== f.id || canon({ ...mine, id: 0 }) !== canon({ ...f, id: 0 })) return (fail(`field ${name}.${key} is built in; keep it as it is`), []);
        }
      const def: TypeDef = { id: old.id, fields, seq };
      if (typeof op.convert === 'string') converts.push({ name, id: old.id, from: old, to: def, source: op.convert });
      return [change(name, def, { ...extra, ...(typeof op.convert === 'string' && { convert: op.convert }) })];
    },
    /** Binds the room to the types its code uses, as they are now. */
    bind(data: DataManifest | undefined): Obj[] {
      const used = new Set([...(data?.read ?? []), ...(data?.write ?? [])]);
      const out: Obj[] = [];
      const v = view();
      for (const name of used) {
        if (put.has(name) || !v[name]) continue;
        if (canon(binding?.[name]) !== canon(v[name])) out.push({ op: 'type.put', name, type: v[name] });
      }
      for (const name of Object.keys(binding ?? {})) if (!used.has(name) && !put.has(name) && !gone.has(name)) out.push({ op: 'type.drop', name });
      return out;
    },
  };
}
