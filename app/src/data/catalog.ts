/**
 * Her types by permanent id, and how each room and she see them by name
 * (docs/design_data_layer.md §4.1.1). Records hold ids; names are turned into
 * ids here, at the store's edge, and back.
 */
import type { RoomTypes } from '../protocol/persistence';
import { BUILT_IN_DEFS, isObject, reject, type Bindings, type FieldDef, type FieldPatch, type FieldSpec, type Query, type Row, type TypeDef, type TypeSpec, type Types, type Write } from './schema';

/** A row of the store's `types` table. A built-in type's row holds only her fields. */
export interface Entry { id: string; name: string; def: TypeDef; removed: string | null }

const SYSTEM_KEYS = new Set(['id', 'owner', 'createdAt', 'updatedAt']);
const builtInDef = (id: string): TypeDef | undefined => (Object.hasOwn(BUILT_IN_DEFS, id) ? BUILT_IN_DEFS[id] : undefined);
export const isBuiltIn = (id: string) => !!builtInDef(id);

/** A built-in type's row keeps only the fields that are hers. */
export function ownFields(def: TypeDef): TypeDef {
  const base = builtInDef(def.id);
  if (!base) return def;
  const builtInIds = new Set(Object.values(base.fields).map(f => f.id));
  return { ...def, fields: Object.fromEntries(Object.entries(def.fields).filter(([, f]) => !builtInIds.has(f.id))) };
}

export class Catalog {
  private readonly live: Map<string, Entry>;
  private readonly all: Map<string, Entry>;
  constructor(readonly entries: readonly Entry[]) {
    this.all = new Map(entries.map(e => [e.id, e]));
    this.live = new Map(entries.filter(e => !e.removed).map(e => [e.id, e]));
  }
  /** With the definitions a change would make put over the live ones. */
  with(pending?: RoomTypes): Catalog {
    if (!pending || !Object.keys(pending).length) return this;
    const next = new Map(this.all);
    for (const [name, def] of Object.entries(pending))
      if (isObject(def) && typeof def.id === 'string') next.set(def.id, { id: def.id, name, def: ownFields(def as TypeDef), removed: null });
    return new Catalog([...next.values()]);
  }
  entry(id: string): Entry | undefined {
    return this.all.get(id);
  }
  /** A live type's whole definition: a built-in one's own fields with hers. */
  def(id: string): TypeDef | undefined {
    const base = builtInDef(id);
    const e = this.live.get(id);
    if (!e) return base;
    return base ? { ...e.def, id, fields: { ...base.fields, ...e.def.fields } } : e.def;
  }
  /** A live type's name now. */
  name(id: string): string | undefined {
    return this.live.get(id)?.name ?? (builtInDef(id) ? id : undefined);
  }
  /** The live type with this name now. */
  byName(name: string): TypeDef | undefined {
    if (builtInDef(name)) return this.def(name);
    for (const e of this.live.values()) if (e.name === name) return this.def(e.id);
    return undefined;
  }
  /** Every live type by its name now; hidden fields included. */
  current(): Bindings {
    const out: Bindings = {};
    for (const name of Object.keys(BUILT_IN_DEFS)) out[name] = this.def(name)!;
    for (const e of this.live.values()) out[e.name] = this.def(e.id)!;
    return out;
  }
  /** Her types and her fields on built-in ones, by name now. */
  hers(): Bindings {
    return Object.fromEntries([...this.live.values()].map(e => [e.name, e.def]));
  }
  /** Ids of every type and field ever made, removed ones too. */
  usedIds(): number[] {
    return [...this.all.values()].map(e => /^t(\d+)$/.exec(e.id)?.[1]).filter((n): n is string => !!n).map(Number);
  }
  /**
   * The types as a room sees them: its own binding first, by the names it gave
   * them, with the fields it knows, as they are now; then every other live
   * type by its name now. Hidden fields only when asked for.
   */
  view(binding?: RoomTypes, hidden = false): Bindings {
    const bound = new Map<string, string>();
    for (const [name, b] of Object.entries(binding ?? {})) if (isObject(b) && typeof b.id === 'string' && isObject(b.fields)) bound.set(name, b.id);
    const boundIds = new Set(bound.values());
    const out: Bindings = {};
    for (const [name, def] of Object.entries(this.current()))
      if (!boundIds.has(def.id) && !bound.has(name)) out[name] = hidden ? def : withoutHidden(def);
    for (const [name, id] of bound) {
      const def = this.def(id);
      if (!def) continue;
      const byId = new Map(Object.values(def.fields).map(f => [f.id, f]));
      const fields: Record<string, FieldDef> = {};
      for (const [key, f] of Object.entries(binding![name].fields)) {
        const now = isObject(f) ? byId.get(f.id as string) : undefined;
        if (now && (hidden || !now.hidden)) fields[key] = now;
      }
      out[name] = { id, fields };
    }
    return out;
  }
  /** Specs by id, for checking writes in the store: fields by id, `of` a type id, hidden fields left out. */
  ids(): Types {
    return id => {
      const def = this.def(id);
      return def && Object.fromEntries(Object.values(def.fields).filter(f => !f.hidden).map(({ id: key, ...f }) => [key, f as FieldSpec]));
    };
  }
  /** A field's name for messages: the room's name for it, else its name now. */
  label(view: Bindings, typeId: string): (fieldId: string) => string {
    const names = new Map<string, string>();
    for (const [key, f] of Object.entries(this.def(typeId)?.fields ?? {})) names.set(f.id, key);
    for (const d of Object.values(view)) if (d.id === typeId) for (const [key, f] of Object.entries(d.fields)) names.set(f.id, key);
    return id => names.get(id) ?? id;
  }
}

function withoutHidden(def: TypeDef): TypeDef {
  return Object.values(def.fields).some(f => f.hidden) ? { ...def, fields: Object.fromEntries(Object.entries(def.fields).filter(([, f]) => !f.hidden)) } : def;
}

function typeIn(view: Bindings, type: string): TypeDef {
  if (typeof type !== 'string' || !Object.hasOwn(view, type)) reject('Unknown record type ' + String(type));
  return view[type];
}
/** The name a view gives a type id; the id itself when it has none. */
export function nameIn(view: Bindings, typeId: string): string {
  for (const [name, d] of Object.entries(view)) if (d.id === typeId) return name;
  return typeId;
}

/** A write by names, as the store keeps it: by ids. */
export function writeToIds(view: Bindings, w: Write): Write {
  const def = typeIn(view, w.type);
  if (w.op === 'remove') return { ...w, type: def.id };
  if (!isObject(w.fields)) reject('Expected record fields');
  const fields: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(w.fields)) {
    if (!Object.hasOwn(def.fields, key)) reject('Unknown field ' + key);
    fields[def.fields[key].id] = v;
  }
  return { ...w, type: def.id, fields } as Write;
}
/** Fields by id, by the names a definition gives them; ids it does not know are left out. */
export function fieldsToNames(def: TypeDef | undefined, fields: FieldPatch): FieldPatch {
  if (!def) return fields;
  const out: FieldPatch = {};
  for (const [key, f] of Object.entries(def.fields)) if (Object.hasOwn(fields, f.id)) out[key] = fields[f.id];
  return out;
}
/** Fields by name, by the ids a definition gives them. */
export function fieldsToIds(def: TypeDef, fields: FieldPatch): FieldPatch {
  const out: FieldPatch = {};
  for (const [key, v] of Object.entries(fields)) {
    if (!Object.hasOwn(def.fields, key)) reject('Unknown field ' + key);
    out[def.fields[key].id] = v;
  }
  return out;
}
/** A stored row as a view sees it. */
export function rowToNames(view: Bindings, row: Row): Row {
  const { id, type, owner, createdAt, updatedAt, ...fields } = row;
  const name = nameIn(view, type as string);
  return { ...fieldsToNames(view[name], fields as FieldPatch), id, type: name, owner, createdAt, updatedAt } as Row;
}
/** A query by names, by ids. */
export function queryToIds(view: Bindings, q: Query): Query {
  if (!isObject(q)) reject('Invalid query');
  const def = typeIn(view, q.type);
  const key = (k: string) => {
    if (SYSTEM_KEYS.has(k)) return k;
    if (!Object.hasOwn(def.fields, k)) reject('Unknown field ' + k);
    return def.fields[k].id;
  };
  const out: Query = { ...q, type: def.id };
  if (isObject(q.where)) out.where = Object.fromEntries(Object.entries(q.where).map(([k, v]) => [key(k), v]));
  if (Array.isArray(q.orderBy)) out.orderBy = q.orderBy.map(t => (Array.isArray(t) ? [key(t[0]), t[1]] : t)) as Query['orderBy'];
  return out;
}
/** A definition by names as she wrote it: `of` names a type in `view`. */
export function specOfDef(view: Bindings, def: TypeDef, hidden = true): TypeSpec {
  return Object.fromEntries(Object.entries(def.fields).filter(([, f]) => hidden || !f.hidden)
    .map(([key, { id: _, ...f }]) => [key, f.of === undefined ? f : { ...f, of: nameIn(view, f.of) }]));
}
