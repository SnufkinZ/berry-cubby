import { parseArgs, validate } from '../schema';
import { strictSchema } from '../shared';
import { tools } from './fixtures/canonical';

const roomView = tools[0].parameters;

describe('local tool-argument validation', () => {
  it('accepts valid arguments', () => {
    expect(parseArgs('{"room":"planner","parts":["units","map"]}', roomView)).toEqual({
      ok: true,
      value: { room: 'planner', parts: ['units', 'map'] },
    });
  });

  it('reports invalid JSON', () => {
    expect(parseArgs('{"room":', roomView)).toEqual({ ok: false, error: 'Arguments are not valid JSON' });
  });

  it('reports missing, extra, mistyped and out-of-enum fields with paths', () => {
    const result = parseArgs('{"parts":["units","walls"],"extra":1,"page":3}', roomView);
    expect(result.ok).toBe(false);
    const error = (result as { error: string }).error;
    expect(error).toContain('$.room: is required');
    expect(error).toContain('$.parts[1]: must be one of');
    expect(error).toContain('$.extra: is not allowed');
    expect(error).toContain('$.page: must be string');
  });

  it('drops the nulls strict mode sends for optional fields', () => {
    expect(parseArgs('{"room":"planner","page":null,"parts":[]}', roomView)).toEqual({
      ok: true,
      value: { room: 'planner', parts: [] },
    });
  });

  it('keeps null for a required field, and rejects it', () => {
    expect(parseArgs('{"room":null,"parts":[]}', roomView).ok).toBe(false);
  });

  it('checks bounds, lengths, patterns, const and anyOf', () => {
    expect(validate(5, { type: 'integer', minimum: 1, maximum: 4 })).toEqual(['$: must be ≤ 4']);
    expect(validate('ab', { type: 'string', minLength: 3 })).toEqual(['$: must have at least 3 characters']);
    expect(validate('x1', { type: 'string', pattern: '^[a-z]+$' })).toEqual(['$: must match ^[a-z]+$']);
    expect(validate('b', { const: 'a' })).toEqual(['$: must be "a"']);
    expect(validate(1, { anyOf: [{ type: 'string' }, { type: 'null' }] })).toEqual(['$: matches none of the allowed shapes']);
    expect(validate(1.5, { type: 'integer' })).toEqual(['$: must be integer']);
  });

  it('accepts what strictSchema produces for the original schema', () => {
    const strict = strictSchema(roomView);
    expect(validate({ room: 'r', page: null, parts: [] }, strict)).toEqual([]);
  });
});
