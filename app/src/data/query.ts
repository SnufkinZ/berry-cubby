import { builtIn, fieldSpec, isObject, queryable, reject, specOf, valueFor, DataError, type FieldSpec, type Query, type Types } from './schema';
import { dataLimits } from '../protocol/persistence';

const operators = { eq: '=', ne: '!=', lt: '<', lte: '<=', gt: '>', gte: '>=' };
function column(q: Query, key: string, types: Types, use: 'filter' | 'sort'): { sql: string; field: FieldSpec } {
  if (key === 'id' || key === 'owner') return { sql: key, field: { kind: 'text' } };
  if (key === 'createdAt' || key === 'updatedAt') return { sql: key, field: { kind: 'datetime' } };
  const field = fieldSpec(types, q.type, key);
  if (!queryable(field, use)) reject(`A ${field.kind} field cannot be used to ${use}: ${key}`);
  return { sql: "json_extract(fields, '$." + key + (field.kind === 'money' ? '.minor' : '') + "')", field };
}
// Identifiers come only from the schema. All values are bound parameters.
export function compileQuery(q: Query, types: Types = builtIn) {
  specOf(types, q.type);
  const terms = ['type = ?', 'deletedAt IS NULL'];
  const args: (string | number)[] = [q.type];
  if (Object.hasOwn(q, 'id')) {
    if (typeof q.id !== 'string' || !q.id) reject('Expected record id');
    terms.push('id = ?');
    args.push(q.id);
  }
  if (q.where !== undefined && !isObject(q.where)) reject('Invalid filter');
  for (const [key, filter] of Object.entries(q.where ?? {})) {
    const { sql, field } = column(q, key, types, 'filter');
    const bind = (v: unknown) => {
      const value = valueFor(field, v) as string | number | boolean;
      args.push(typeof value === 'boolean' ? Number(value) : value);
      return '?';
    };
    for (const [op, v] of Object.entries(isObject(filter) ? filter : { eq: filter })) {
      if (op === 'in') {
        if (!Array.isArray(v)) reject('Expected a list of filter values');
        terms.push(v.length ? sql + ' IN (' + v.map(bind).join(',') + ')' : '0');
      } else {
        if (!Object.hasOwn(operators, op)) reject('Unknown filter operator');
        terms.push(sql + ' ' + operators[op as keyof typeof operators] + ' ' + bind(v));
      }
    }
  }
  const limit = q.limit ?? dataLimits.records;
  if (!Number.isInteger(limit) || limit < 0 || limit > dataLimits.records) throw new DataError('data_limit', 'Invalid query limit');
  if (q.orderBy !== undefined && !Array.isArray(q.orderBy)) reject('Invalid sort order');
  const order = (q.orderBy ?? []).map(term => {
    if (!Array.isArray(term) || term.length !== 2 || !['asc', 'desc'].includes(term[1])) reject('Invalid sort term');
    return column(q, term[0], types, 'sort').sql + ' ' + term[1];
  });
  if (!order.length) order.push('createdAt ASC');
  order.push('id ASC');
  return { where: terms.join(' AND '), args, order: order.join(', '), limit };
}

