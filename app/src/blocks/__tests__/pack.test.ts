import { art1, sheet } from '../build';
import { BLOCK_TYPES } from '../catalog';
import { contrast, mix } from '../colour';
import { allowedText, checkPack, passes, textBackgrounds } from '../gate';
import { WARM_CABIN } from '../packs/warmCabin';
import { patternOffset, patternOffsets, seedOf } from '../pattern';
import type { StylePack } from '../types';

describe('colour helpers', () => {
  it('computes WCAG contrast', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#777777')).toBe(1);
  });
  it('mixes in OKLab with fixed ends', () => {
    expect(mix('#102030', '#F0E0D0', 0)).toBe('#102030');
    expect(mix('#102030', '#F0E0D0', 1)).toBe('#F0E0D0');
    expect(mix('#000000', '#FFFFFF', 0.5)).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe('patterns', () => {
  it('are deterministic and stay within the declared offsets', () => {
    for (const t of BLOCK_TYPES) {
      const rule = WARM_CABIN.materials[t.id].pattern;
      const allowed = new Set(patternOffsets(rule));
      const seed = seedOf(t.id);
      for (let y = 0; y < 12; y++)
        for (let x = 0; x < 12; x++) {
          const o = patternOffset(rule, x, y, seed);
          expect(allowed.has(o)).toBe(true);
          expect(patternOffset(rule, x, y, seed)).toBe(o);
        }
    }
  });
  it('shifts cycling patterns by phase', () => {
    const rule = { kind: 'stripe', w: 1, dir: 'v', offset: 1, cycle: { fps: 4 } } as const;
    expect(patternOffset(rule, 0, 0, 1, 1)).toBe(patternOffset(rule, 1, 0, 1, 0));
  });
});

describe('Warm Cabin pack v1', () => {
  it('passes the gate', () => {
    expect(checkPack(WARM_CABIN)).toEqual([]);
  });

  it('ramps keep the base in the middle', () => {
    for (const m of Object.values(WARM_CABIN.materials))
      for (const c of Object.values(m.colours)) expect(c.ramp[2]).toBe(c.base);
  });

  it('checks base, pattern colours and the contact shade', () => {
    const bgs = textBackgrounds(WARM_CABIN, 'planks:oak');
    const oak = WARM_CABIN.materials.planks.colours.oak;
    expect(bgs).toEqual(expect.arrayContaining([oak.base, oak.ramp[1], oak.ramp[3]]));
    expect(bgs).not.toContain(oak.ramp[0]);
    // the board seam and the contact shade are the same shade
    expect(bgs.length).toBe(3);
  });

  it('lets a colour entry override its type default', () => {
    expect(allowedText(WARM_CABIN, 'planks:oak')).toContain('ink');
    expect(allowedText(WARM_CABIN, 'planks:walnut')).toEqual([]);
  });

  it('catches a failing pair and a missing material', () => {
    const broken: StylePack = {
      ...WARM_CABIN,
      textOn: { ...WARM_CABIN.textOn, 'planks:walnut': ['ink'] },
      materials: { ...WARM_CABIN.materials },
    };
    delete broken.materials.mist;
    const kinds = checkPack(broken).map(p => `${p.kind} ${p.detail}`);
    expect(kinds).toContain('contrast ink on planks:walnut');
    expect(kinds).toContain('missing-material mist');
    expect(passes(WARM_CABIN, 'ink', 'planks:walnut')).toBe(false);
  });
});

it('checks the active icon against both the tile and the smooth raised circle', () => {
  const pack = { ...WARM_CABIN, chrome: { ...WARM_CABIN.chrome!, inkActive: 'paper' } };
  const details = checkPack(pack).map(problem => problem.detail);
  expect(details).toContain('chrome icon on tab');
  expect(details).toContain('chrome active icon on raised circle');
  expect(checkPack({ ...WARM_CABIN, chrome: { navBar: 'pixel' } })).toContainEqual({
    kind: 'bad-chrome', detail: 'missing colours, skins or icons',
  });
});

it('rejects chrome ink that passes against the title outline but disappears on buttons', () => {
  const pack = { ...WARM_CABIN, chrome: { ...WARM_CABIN.chrome!, ink: 'paper', outline: 'ink' } };
  expect(checkPack(pack).map(problem => problem.detail)).toEqual(expect.arrayContaining([
    'chrome avatar on pixel ring', 'chrome back icon on pixel button', 'chrome icons on smooth buttons',
  ]));
});

it('rejects a transparent pixel face behind the back arrow', () => {
  const border = sheet(3, 3, (x, y) => x === 1 && y === 1 ? null : 'paint:apricot');
  const tab = art1({ ...border, stretch: { kind: 'nine', top: 1, right: 1, bottom: 1, left: 1 } });
  const pack = { ...WARM_CABIN, chrome: { ...WARM_CABIN.chrome!, tab } };
  expect(checkPack(pack)).toContainEqual({ kind: 'contrast', detail: 'chrome back icon on pixel button' });
});

it('checks pixel back button contrast under the mirrored RTL arrow', () => {
  // At 3×, only the mirrored glyph touches this one darker cell.
  const face = sheet(13, 13, (x, y) => x === 7 && y === 4 ? 'paint:ink' : 'paint:cream');
  const tab = art1({ ...face, stretch: { kind: 'nine', top: 6, right: 6, bottom: 6, left: 6 } });
  const pack = {
    ...WARM_CABIN,
    text: { ...WARM_CABIN.text, testActive: '#7d7d7d' },
    chrome: { ...WARM_CABIN.chrome!, inkActive: 'testActive', tab },
  };
  expect(checkPack(pack)).toEqual([{ kind: 'contrast', detail: 'chrome back icon on pixel button' }]);
});
