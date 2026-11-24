import type { FieldPatch, Fields, TypeName } from '../protocol/persistence';
export type { DataManifest, FieldPatch, Fields, Query, Results, Row, Subscription, TypeName, Write } from '../protocol/persistence';

/** Shared by the trusted host and the guest's early validation. */
export const schema = {
  task: { title: 'text!', done: 'boolean', due: 'date', important: 'boolean', note: 'text', goal: 'ref' },
  note: { title: 'text', body: 'text!' },
  goal: { title: 'text!', done: 'boolean', due: 'date' },
  event: { title: 'text!', start: 'datetime!', end: 'datetime', allDay: 'boolean', place: 'text' },
} as const satisfies Record<TypeName, Record<string, string>>;
export class DataError extends Error {
  readonly code: string;
  constructor(code: string, detail: string) { super(detail); this.code = code; }
}
export function reject(detail: string): never { throw new DataError('data_rejected', detail); }
export function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
export function checkType(v: unknown): asserts v is TypeName {
  if (typeof v !== 'string' || !Object.hasOwn(schema, v)) reject('Unknown record type');
}
export function fieldKind(type: TypeName, key: string) {
  const fields: Record<string, string> = schema[type];
  if (!Object.hasOwn(fields, key)) reject('Unknown field ' + key);
  return fields[key].replace('!', '');
}
export function valueFor(kind: string, value: unknown): string | boolean | number {
  if (kind === 'boolean' && typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (kind === 'text' && Array.from(value).length <= 10000) return value;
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
  return reject('Invalid ' + kind + ' value');
}
export function fieldsFor(type: TypeName, input: unknown, insert: true): Fields;
export function fieldsFor(type: TypeName, input: unknown, insert: boolean): FieldPatch;
export function fieldsFor(type: TypeName, input: unknown, insert: boolean): FieldPatch {
  checkType(type);
  if (!isObject(input)) reject('Expected record fields');
  const result: FieldPatch = {};
  for (const [key, v] of Object.entries(input)) {
    const kind = fieldKind(type, key);
    const spec: Record<string, string> = schema[type];
    const optional = !spec[key].endsWith('!') && kind !== 'boolean';
    result[key] = !insert && optional && v === null ? null : valueFor(kind, v);
  }
  if (insert) for (const [key, kind] of Object.entries(schema[type])) {
    if (Object.hasOwn(result, key)) continue;
    if (kind.endsWith('!')) reject('Missing field ' + key);
    if (kind === 'boolean') result[key] = false;
  }
  return result;
}

