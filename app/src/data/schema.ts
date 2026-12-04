import type { FieldPatch, Fields, RoomTypes, TypeName } from '../protocol/persistence';
export type { DataManifest, FieldPatch, Fields, Money, Query, Results, Row, Subscription, TypeName, Value, Write } from '../protocol/persistence';

/** Record types and their fields (docs/design_data_layer.md §4.1, §4.1.1). */
export const KINDS = ['text', 'number', 'money', 'date', 'datetime', 'duration', 'boolean', 'choice', 'choices', 'ref'] as const;
export type Kind = (typeof KINDS)[number];
export interface FieldSpec {
  kind: Kind;
  required?: true;
  /** For `choice` and `choices`. */
  choices?: string[];
  /** For `ref`: the type it points to (its name in a spec she writes, its id in a `FieldDef`). */
  of?: TypeName;
  /** Kept in the records, out of every room's reach (§4.1.1). */
  hidden?: true;
}
export type TypeSpec = Record<string, FieldSpec>;
/** A field with its permanent id. */
export interface FieldDef extends FieldSpec { id: string }
/** A type with its permanent id and its fields by name; `seq` is the last field number used. */
export interface TypeDef { id: string; fields: Record<string, FieldDef>; seq?: number }
/** Types by the names someone sees them by. */
export type Bindings = Record<TypeName, TypeDef>;
/** Finds a type by name; undefined when there is none. */
export type Types = (type: TypeName) => TypeSpec | undefined;

/** The platform's own types. Shared by the trusted host and the guest's early validation. */
export const BUILT_IN: Record<string, TypeSpec> = {
  task: { title: { kind: 'text', required: true }, done: { kind: 'boolean' }, due: { kind: 'date' }, important: { kind: 'boolean' }, note: { kind: 'text' }, goal: { kind: 'ref', of: 'goal' } },
  note: { title: { kind: 'text' }, body: { kind: 'text', required: true } },
  goal: { title: { kind: 'text', required: true }, done: { kind: 'boolean' }, due: { kind: 'date' } },
  event: { title: { kind: 'text', required: true }, start: { kind: 'datetime', required: true }, end: { kind: 'datetime' }, allDay: { kind: 'boolean' }, place: { kind: 'text' } },
};
export const builtIn: Types = type => (Object.hasOwn(BUILT_IN, type) ? BUILT_IN[type] : undefined);
/** A built-in type and its own fields have their names as ids, so records from before keep their shape. */
export const BUILT_IN_DEFS: Bindings = Object.fromEntries(Object.entries(BUILT_IN).map(([name, spec]) =>
  [name, { id: name, fields: Object.fromEntries(Object.entries(spec).map(([key, f]) => [key, { ...f, id: key }])) }]));

/** Specs by name from bindings: `of` becomes the name the bindings give that type; hidden fields are left out unless asked for. */
export function specsOf(given: Bindings | RoomTypes | undefined, hidden = false): Record<string, TypeSpec> {
  const bindings = given as Bindings | undefined;
  const names = new Map(Object.entries(bindings ?? {}).filter(([, d]) => d && typeof d.id === 'string').map(([name, d]) => [d.id, name]));
  return Object.fromEntries(Object.entries(bindings ?? {}).filter(([, d]) => isObject(d) && isObject(d.fields)).map(([name, d]) => [name, Object.fromEntries(
    Object.entries(d.fields).filter(([, f]) => hidden || !f.hidden).map(([key, { id: _, ...f }]) => [key, f.of === undefined ? f : { ...f, of: names.get(f.of) ?? f.of }]))]));
}

export const TYPE_LIMITS = { types: 64, fields: 32, choices: 32, name: 32 };
const NAME = /^[a-z][a-z0-9_]*$/;
const SYSTEM = new Set(['id', 'type', 'owner', 'createdAt', 'updatedAt']);

export class DataError extends Error {
  readonly code: string;
  constructor(code: string, detail: string) { super(detail); this.code = code; }
}
export function reject(detail: string): never { throw new DataError('data_rejected', detail); }
export function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
/** A name a type or field could have. Whether the type exists is for `specOf`. */
export function checkType(v: unknown): asserts v is TypeName {
  if (typeof v !== 'string' || !isName(v)) reject('Unknown record type');
}
const isName = (v: string) => NAME.test(v) && v.length <= TYPE_LIMITS.name && !SYSTEM.has(v);

/** Built-in fields, then the store's, then the room's own; an earlier field is never replaced. */
export function typesWith(...layers: (Types | Record<string, TypeSpec> | undefined)[]): Types {
  const all = [builtIn, ...layers].map(l => (typeof l === 'function' ? l : l ? (t: TypeName) => (Object.hasOwn(l, t) ? l[t] : undefined) : undefined));
  return type => {
    let out: TypeSpec | undefined;
    for (const find of all) {
      const spec = find?.(type);
      if (spec) out = { ...spec, ...out };
    }
    return out;
  };
}
export function specOf(types: Types, type: TypeName): TypeSpec {
  checkType(type);
  return types(type) ?? reject('Unknown record type ' + type);
}
export function fieldSpec(types: Types, type: TypeName, key: string): FieldSpec {
  const spec = specOf(types, type);
  if (!Object.hasOwn(spec, key)) reject('Unknown field ' + key);
  return spec[key];
}
/** @deprecated by `fieldSpec`; the kind of a field. */
export function fieldKind(type: TypeName, key: string, types: Types = builtIn) {
  return fieldSpec(types, type, key).kind;
}

const CURRENCY = /^[A-Z]{3}$/;
export function valueFor(field: FieldSpec | Kind, value: unknown): Fields[string] {
  const { kind, choices } = typeof field === 'string' ? { kind: field, choices: undefined } : field;
  if (kind === 'boolean' && typeof value === 'boolean') return value;
  if (kind === 'number' && typeof value === 'number' && Number.isFinite(value)) return value;
  if (kind === 'duration' && Number.isInteger(value) && (value as number) >= 0) return value as number;
  if (kind === 'money' && isObject(value) && Number.isSafeInteger(value.minor) && typeof value.currency === 'string' && CURRENCY.test(value.currency)
    && Object.keys(value).length === 2) return { minor: value.minor as number, currency: value.currency };
  if (kind === 'choices' && Array.isArray(value) && value.every(v => typeof v === 'string' && choices?.includes(v)) && new Set(value).size === value.length)
    return [...value] as string[];
  if (typeof value === 'string') {
    if (kind === 'text' && Array.from(value).length <= 10000) return value;
    if (kind === 'choice' && choices?.includes(value)) return value;
    if (kind === 'ref' && value.length) return value;
    if (kind === 'date' && /^\d{4}-\d\d-\d\d$/.test(value)) {
      const date = new Date(value + 'T00:00:00Z');
      if (Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value) return value;
    }
    if (kind === 'datetime' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value))) {
      valueFor('date', value.slice(0, 10));
      return new Date(value).toISOString();
    }
  }
  return reject('Invalid ' + kind + ' value' + (choices && (kind === 'choice' || kind === 'choices') ? ': choices are ' + choices.join(', ') : ''));
}

/**
 * Checks a write's fields against the type. `lenient`: the guest's early check,
 * which leaves fields it does not know to the host.
 */
export function fieldsFor(type: TypeName, input: unknown, insert: true, types?: Types, lenient?: boolean, label?: (key: string) => string): Fields;
export function fieldsFor(type: TypeName, input: unknown, insert: boolean, types?: Types, lenient?: boolean, label?: (key: string) => string): FieldPatch;
export function fieldsFor(type: TypeName, input: unknown, insert: boolean, types: Types = builtIn, lenient = false, label: (key: string) => string = k => k): FieldPatch {
  const spec = specOf(types, type);
  if (!isObject(input)) reject('Expected record fields');
  const result: FieldPatch = {};
  for (const [key, v] of Object.entries(input)) {
    if (!Object.hasOwn(spec, key)) {
      if (lenient && !SYSTEM.has(key)) { result[key] = v as Fields[string]; continue; }
      reject('Unknown field ' + label(key));
    }
    const field = spec[key];
    const optional = !field.required && field.kind !== 'boolean';
    try {
      result[key] = !insert && optional && v === null ? null : valueFor(field, v);
    } catch (e) {
      if (e instanceof DataError) reject(`${label(key)}: ${e.message}`);
      throw e;
    }
  }
  if (insert) for (const [key, field] of Object.entries(spec)) {
    if (Object.hasOwn(result, key)) continue;
    if (field.required) reject('Missing field ' + label(key));
    if (field.kind === 'boolean') result[key] = false;
  }
  return result;
}

/** Whether a definition she wrote can be a type: names, kinds, choices and targets. Returns the problem. */
export function checkTypeSpec(name: string, spec: unknown, types: Types): string | undefined {
  if (!isName(name)) return `type name "${name}": lowercase letters, digits and _, starting with a letter, at most ${TYPE_LIMITS.name}, not a system field name`;
  if (!isObject(spec) || !Object.keys(spec).length) return `type ${name}: fields must be an object of at least one field`;
  if (Object.keys(spec).length > TYPE_LIMITS.fields) return `type ${name}: at most ${TYPE_LIMITS.fields} fields`;
  for (const [key, f] of Object.entries(spec)) {
    const at = `${name}.${key}`;
    if (!isName(key)) return `field ${at}: lowercase letters, digits and _, starting with a letter, not a system field name`;
    if (!isObject(f) || !KINDS.includes(f.kind as Kind)) return `field ${at}: kind is one of ${KINDS.join(', ')}`;
    if (Object.keys(f).some(k => !['kind', 'required', 'choices', 'of', 'hidden'].includes(k))) return `field ${at}: only kind, required, choices, of and hidden`;
    if (f.required !== undefined && f.required !== true) return `field ${at}: required is true or absent`;
    if (f.hidden !== undefined && f.hidden !== true) return `field ${at}: hidden is true or absent`;
    if (f.hidden && f.required) return `field ${at}: a hidden field cannot be required; nothing could write it`;
    const choosing = f.kind === 'choice' || f.kind === 'choices';
    if (choosing !== (f.choices !== undefined)) return `field ${at}: choices go with kind choice or choices, and only there`;
    if (choosing) {
      const list = f.choices;
      if (!Array.isArray(list) || !list.length || list.length > TYPE_LIMITS.choices || !list.every(c => typeof c === 'string' && c.length > 0 && c.length <= 64) || new Set(list).size !== list.length)
        return `field ${at}: choices are 1 to ${TYPE_LIMITS.choices} different texts`;
    }
    if ((f.kind === 'ref') !== (f.of !== undefined)) return `field ${at}: of goes with kind ref, and only there`;
    if (f.kind === 'ref' && (typeof f.of !== 'string' || !types(f.of))) return `field ${at}: of names a type there is (${String(f.of)} is not)`;
  }
  return undefined;
}

export const sameField = (a: FieldSpec, b: FieldSpec) => a.kind === b.kind && !!a.required === !!b.required && a.of === b.of
  && !!a.hidden === !!b.hidden && JSON.stringify(a.choices ?? []) === JSON.stringify(b.choices ?? []);
const same = sameField;
/** Whether `next` only adds to `old`: a field that exists stays as it is, a new one is not required. */
export function addsOnly(name: string, old: TypeSpec | undefined, next: TypeSpec): string | undefined {
  if (!old) return undefined;
  for (const [key, f] of Object.entries(next)) {
    if (!Object.hasOwn(old, key)) {
      if (f.required) return `field ${name}.${key}: a field added to a type that exists cannot be required; its records have no value for it`;
      continue;
    }
    if (!same(old[key], f)) return `field ${name}.${key} exists as ${JSON.stringify(old[key])}; to change it, give the whole type with replace: true`;
  }
  return undefined;
}
/** The fields of `old` and `next` together. */
export const joinSpec = (old: TypeSpec | undefined, next: TypeSpec): TypeSpec => ({ ...old, ...next });

/** Where a field can be filtered and sorted (§4.1.1). */
export function queryable(field: FieldSpec, use: 'filter' | 'sort'): boolean {
  if (field.kind === 'choices') return false;
  return !(field.kind === 'money' && use === 'filter');
}
/** Equal stored values; money and choices are objects. */
export const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** @deprecated: the built-in types; read types through a `Types`. */
export const schema = BUILT_IN;
