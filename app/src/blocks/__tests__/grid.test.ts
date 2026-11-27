import { DENSITIES, blockPt, blockPx, columnBlocks, halfPt, halfPx, minHitBlocks, narrowestColumn } from '../grid';

describe('grid geometry', () => {
  it('sizes blocks as floor(3r), never wider than 3pt', () => {
    expect(DENSITIES.map(blockPx)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 12]);
    for (const r of DENSITIES) expect(blockPt(r)).toBeLessThanOrEqual(3);
    expect(blockPt(2.625)).toBeCloseTo(2.667, 2);
  });

  it('sizes half blocks as floor(1.5r)', () => {
    expect(halfPx(1)).toBe(1);
    expect(halfPx(2.625)).toBe(3);
    expect(halfPx(3)).toBe(4);
    expect(16 * halfPt(3) * 3).toBe(64);
  });

  it('finds the narrowest column of 106 blocks at 320pt', () => {
    expect(narrowestColumn()).toBe(106);
    for (const r of [1, 2, 3, 4]) expect(columnBlocks(320, r).blocks).toBe(106);
    expect(columnBlocks(320, 2.625).blocks).toBe(120);
  });

  it('splits leftover pixels evenly', () => {
    const { blocks, inset } = columnBlocks(320, 1);
    expect(blocks * 3 + inset * 2).toBe(320);
  });

  it('makes hit boxes at least 44pt at every density', () => {
    for (const r of DENSITIES) {
      const n = minHitBlocks(r);
      expect((n * blockPx(r)) / r).toBeGreaterThanOrEqual(44);
      expect(((n - 1) * blockPx(r)) / r).toBeLessThan(44);
    }
    expect(minHitBlocks(1)).toBe(15);
  });
});
