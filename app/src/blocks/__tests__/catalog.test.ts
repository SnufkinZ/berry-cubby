import { BLOCK_TYPES, TYPE_ALIASES, blockType, props, resolveRef } from '../catalog';
import { PROPERTIES, fullProps, validProp } from '../registry';

describe('property registry', () => {
  it('has the v0 properties with valid defaults', () => {
    expect(PROPERTIES.map(p => p.id)).toEqual([
      'thickness', 'opacity', 'light', 'surface', 'reflect', 'gravity', 'flammability', 'growth', 'beam',
    ]);
    for (const p of PROPERTIES) expect(validProp(p.id, p.default)).toBe(true);
    expect(PROPERTIES.filter(p => p.status === 'active').map(p => p.id)).toEqual(['thickness', 'opacity', 'light', 'surface', 'reflect']);
  });

  it('rejects out-of-range and unknown values', () => {
    expect(validProp('thickness', 9)).toBe(false);
    expect(validProp('opacity', 'clear')).toBe(false);
    expect(validProp('gravity', 1)).toBe(false);
    expect(validProp('colour', 'red')).toBe(false);
  });

  it('fills defaults and ignores unknown ids', () => {
    const p = fullProps({ thickness: 3, sparkle: true });
    expect(p.thickness).toBe(3);
    expect(p.opacity).toBe('solid');
    expect('sparkle' in p).toBe(false);
  });
});

describe('block catalog v0', () => {
  it('has unique ids and valid props on every type', () => {
    const ids = BLOCK_TYPES.map(t => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of BLOCK_TYPES) {
      for (const [k, v] of Object.entries(t.props)) expect([t.id, k, validProp(k, v)]).toEqual([t.id, k, true]);
      expect(new Set(t.colours).size).toBe(t.colours.length);
    }
  });

  it('curates 8–16 colours per material and 32–48 for paint', () => {
    for (const t of BLOCK_TYPES) {
      const [lo, hi] = t.id === 'paint' ? [32, 48] : [8, 16];
      expect(t.colours.length).toBeGreaterThanOrEqual(lo);
      expect(t.colours.length).toBeLessThanOrEqual(hi);
    }
  });

  it('allows half grain only for paint', () => {
    expect(BLOCK_TYPES.filter(t => t.grain === 'half').map(t => t.id)).toEqual(['paint']);
  });

  it('connects only to existing types', () => {
    for (const t of BLOCK_TYPES)
      for (const c of t.placement?.connects ?? []) expect(blockType(c)?.id).toBe(c);
  });

  it('resolves refs, defaults and aliases', () => {
    expect(resolveRef('planks:oak')?.ref).toBe('planks:oak');
    expect(resolveRef('planks')?.ref).toBe('planks:oak');
    expect(resolveRef('wood:walnut')?.ref).toBe('planks:walnut');
    expect(resolveRef('paint:white')?.ref).toBe('paint:cream');
    expect(resolveRef('planks:purple')).toBeUndefined();
    expect(resolveRef('lava')).toBeUndefined();
    for (const target of Object.values(TYPE_ALIASES)) expect(blockType(target)).toBeDefined();
  });

  it('gives properties from the type alone', () => {
    expect(props('glow:honey')?.light).toBe(6);
    expect(props('glow:rose')).toEqual(props('glow:honey'));
    expect(props('sand')?.gravity).toBe(true);
    expect(props('nothing')).toBeUndefined();
  });
});
