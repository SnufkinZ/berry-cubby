/** The wall's pages and its light (design_music §4.4). */
import { BARS_PER_PAGE, wallLayout, wallLightX, wallPageArt, wallPageAt } from '../wallArt';
import { RAINY_NIGHT } from './rainyNight';

const BAR = 8; // steps a 4/4 bar has at L:1/8

describe('the wall pages through whole bars', () => {
  it('cuts the score into pages of at most four whole bars, end to end', () => {
    const l = wallLayout(RAINY_NIGHT, 'rain', { w: 66, h: 20 });
    expect(l.pages[0][0]).toBe(0);
    l.pages.forEach(([from, to], i) => {
      expect(from % BAR).toBe(0);
      expect(to - from).toBeLessThanOrEqual(BARS_PER_PAGE * BAR);
      if (i) expect(from).toBe(l.pages[i - 1][1]);
    });
    expect(l.pages[l.pages.length - 1][1]).toBe(28 * BAR);
    // Four bars fit twice over: each step is grown to two blocks.
    expect(l.pages[0][1]).toBe(4 * BAR);
    expect(l.gx).toBe(2);
  });

  it('shows fewer bars on a narrow wall, never a broken one', () => {
    const l = wallLayout(RAINY_NIGHT, 'rain', { w: 20, h: 12 });
    expect(l.pages[0]).toEqual([0, 2 * BAR]);
    const tiny = wallLayout(RAINY_NIGHT, 'rain', { w: 6, h: 6 });
    expect(tiny.pages[0]).toEqual([0, BAR]);
    expect(tiny.x).toBeGreaterThan(1);
  });

  it('draws each page at the wall’s size, and only the notes on that page', () => {
    const l = wallLayout(RAINY_NIGHT, 'rain', { w: 66, h: 20 });
    const first = wallPageArt(l, 0);
    const sheet = first.base[0];
    expect([sheet.w, sheet.h, sheet.rows.length]).toEqual([66, 20, 20]);
    expect(sheet.rows.every((r) => r.length === 66)).toBe(true);
    // The first bars are only the guitar (voice 3, drawn as '2'); the piano comes in on the second page.
    expect(sheet.rows.join('')).not.toMatch(/[01]/);
    expect(wallPageArt(l, 1).base[0].rows.join('')).toMatch(/0/);
    expect(wallPageArt(l, 0)).toBe(first);
  });

  it('finds the page that holds a time, and where the light stands on it', () => {
    const l = wallLayout(RAINY_NIGHT, 'rain', { w: 66, h: 20 });
    const pageS = 4 * BAR * l.stepSeconds;
    expect(wallPageAt(l, 0)).toBe(0);
    expect(wallPageAt(l, pageS - 0.01)).toBe(0);
    expect(wallPageAt(l, pageS)).toBe(1);
    expect(wallPageAt(l, 1e6)).toBe(l.pages.length - 1);
    expect(wallLightX(l, 0)).toBe(1 + l.ox);
    // A step on is gx blocks on; a new page starts the light at the left again.
    expect(wallLightX(l, l.stepSeconds)).toBeCloseTo(1 + l.ox + l.gx);
    expect(wallLightX(l, pageS)).toBeCloseTo(1 + l.ox);
  });
});
