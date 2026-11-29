/**
 * Local tool-argument validation (design_agent §4.3.4): arguments are
 * checked against the tool's JSON Schema whether or not the provider
 * enforced it. The supported subset is what our tool schemas use: `type`
 * (one or several), `properties`, `required`, `additionalProperties`
 * (boolean), `items`, `enum`, `const`, `anyOf`, `oneOf`, string and array
 * lengths, numeric bounds and `pattern`.
 */
import type { JsonSchema } from './types';

export type ArgsResult = { ok: true; value: unknown } | { ok: false; error: string };

/** Parses and validates a tool call's argument string. */
export function parseArgs(args: string, schema: JsonSchema): ArgsResult {
  let value: unknown;
  try {
    value = args.trim() ? JSON.parse(args) : {};
  } catch {
    return { ok: false, error: 'Arguments are not valid JSON' };
  }
  value = dropOptionalNulls(value, schema);
  const errors = validate(value, schema);
  return errors.length ? { ok: false, error: errors.slice(0, 5).join('; ') } : { ok: true, value };
}

/** Returns the problems found, as `path: problem` strings; empty when valid. */
export function validate(value: unknown, schema: JsonSchema, path = '$'): string[] {
  const errors: string[] = [];
  const fail = (problem: string) => errors.push(`${path}: ${problem}`);

  if ('const' in schema && !equal(value, schema.const)) fail(`must be ${JSON.stringify(schema.const)}`);
  if (Array.isArray(schema.enum) && !schema.enum.some((option) => equal(option, value))) {
    fail(`must be one of ${schema.enum.map((option) => JSON.stringify(option)).join(', ')}`);
  }
  if (Array.isArray(schema.anyOf) && !schema.anyOf.some((sub) => validate(value, sub as JsonSchema, path).length === 0)) {
    fail('matches none of the allowed shapes');
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.filter((sub) => validate(value, sub as JsonSchema, path).length === 0).length !== 1) {
    fail('must match exactly one allowed shape');
  }

  const types = schema.type === undefined ? null : Array.isArray(schema.type) ? (schema.type as string[]) : [schema.type as string];
  if (types && !types.some((type) => is(value, type))) {
    fail(`must be ${types.join(' or ')}`);
    return errors;
  }

  if (typeof value === 'string') {
    const length = Array.from(value).length;
    if (typeof schema.minLength === 'number' && length < schema.minLength) fail(`must have at least ${schema.minLength} characters`);
    if (typeof schema.maxLength === 'number' && length > schema.maxLength) fail(`must have at most ${schema.maxLength} characters`);
    if (typeof schema.pattern === 'string' && !new RegExp(schema.pattern, 'u').test(value)) fail(`must match ${schema.pattern}`);
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) fail(`must be ≥ ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) fail(`must be ≤ ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) fail(`must have at least ${schema.minItems} items`);
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) fail(`must have at most ${schema.maxItems} items`);
    if (isObject(schema.items)) value.forEach((item, i) => errors.push(...validate(item, schema.items as JsonSchema, `${path}[${i}]`)));
  }
  if (isObject(value)) {
    const properties = isObject(schema.properties) ? (schema.properties as Record<string, JsonSchema>) : {};
    for (const key of (schema.required as string[] | undefined) ?? []) {
      if (!Object.hasOwn(value, key)) errors.push(`${path}.${key}: is required`);
    }
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) errors.push(...validate(item, properties[key], `${path}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${path}.${key}: is not allowed`);
    }
  }
  return errors;
}

/**
 * Strict mode makes optional properties nullable (shared.ts strictSchema),
 * so a model may send `null` for "absent". Those nulls are removed before
 * validation, at every depth.
 */
export function dropOptionalNulls(value: unknown, schema: JsonSchema): unknown {
  if (Array.isArray(value) && isObject(schema.items)) return value.map((item) => dropOptionalNulls(item, schema.items as JsonSchema));
  if (!isObject(value) || !isObject(schema.properties)) return value;
  const properties = schema.properties as Record<string, JsonSchema>;
  const required = new Set((schema.required as string[] | undefined) ?? []);
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === null && !required.has(key) && Object.hasOwn(properties, key)) continue;
    out[key] = Object.hasOwn(properties, key) ? dropOptionalNulls(item, properties[key]) : item;
  }
  return out;
}

function is(value: unknown, type: string): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isObject(value);
    default:
      return false;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
