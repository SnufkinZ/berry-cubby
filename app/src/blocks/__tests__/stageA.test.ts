import { WARM_CABIN } from '../packs/warmCabin';
import { fitSheet, resolveArt, selectSheets } from '../stageA';
import type { Art, Sheet, StylePack } from '../types';

const P = WARM_CABIN;
const sheet = (legend: Record<string, string>, rows: string[], stretch?: Sheet['stretch']): Sheet => ({
  w: rows[0].length,
  h: rows.length,
  legend,
  rows,
  ...(stretch ? { stretch } : {}),
});
const art = (...base: Sheet[]): Art => ({ grain: 'block', base });
const ramp = (ref: string) => {
  const [t, c] = ref.split(':');
  return P.materials[t].colours[c].ramp;
};
const at = (r: ReturnType<typeof resolveArt>, x: number, y: number) => r.cells[y * r.w + x];

describe('variant selection', () => {
  const a: Art = {
    grain: 'block',
    base: [sheet({ b: 'paint:poppy' }, ['b'])],
    steps: { at: [0, 0.5], sheets: [[sheet({ b: 'paint:mint' }, ['b'])], [sheet({ b: 'paint:sky' }, ['b'])]] },
    states: {
      checked: { sheets: [sheet({ b: 'paint:ink' }, ['b'])] },
      pressed: { offset: { x: 0, y: 1 } },
      focus: { sheets: [sheet({ b: 'paint:honey' }, ['b'])], offset: { x: 1, y: 0 } },
    },
  };
  it('picks the highest step reached', () => {
    expect(selectSheets(a, { value: 0.7 }).sheets[0].legend.b).toBe('paint:sky');
    expect(selectSheets(a, { value: 0.2 }).sheets[0].legend.b).toBe('paint:mint');
    expect(selectSheets(a).sheets[0].legend.b).toBe('paint:poppy');
  });
  it('stacks states in order and adds offsets', () => {
    const s = selectSheets(a, { value: 0.7, states: new Set(['focus', 'pressed', 'checked']) });
    expect(s.sheets.map(x => x.legend.b)).toEqual(['paint:sky', 'paint:ink', 'paint:honey']);
    expect(s.offset).toEqual({ x: 1, y: 1 });
  });
});

describe('stretch', () => {
  it('keeps nine-slice corners and repeats the middle', () => {
    const s = sheet({}, ['abc', 'def', 'ghi'], { kind: 'nine', left: 1, right: 1, top: 1, bottom: 1 });
    expect(fitSheet(s, 5, 4).rows).toEqual(['abbbc', 'deeef', 'deeef', 'ghhhi']);
  });
  it('repeats a range on one axis only', () => {
    const s = sheet({}, ['abcd'], { kind: 'repeat', x: [1, 3] });
    expect(fitSheet(s, 8, 9).rows).toEqual(['abcbcbcd']);
  });
});

describe('stage A colours', () => {
  it('gives flat paint exactly its base', () => {
    const r = resolveArt(art(sheet({ p: 'paint:poppy' }, ['ppp', 'ppp'])), P);
    expect(new Set(r.cells.map(c => c?.colour))).toEqual(new Set([P.materials.paint.colours.poppy.base]));
  });

  it('lights the outline facing the light (a lip); the far side keeps its colour', () => {
    const r = resolveArt(art(sheet({ m: 'metal:brass' }, Array(6).fill('m'.repeat(8)))), P);
    const rp = ramp('metal:brass');
    expect(at(r, 3, 0)?.colour).toBe(rp[3]);
    expect(at(r, 0, 3)?.colour).toBe(rp[3]);
    expect(at(r, 3, 5)?.colour).toBe(rp[2]);
    expect(at(r, 7, 3)?.colour).toBe(rp[2]);
    expect(at(r, 3, 3)?.colour).toBe(rp[2]);
  });

  it('takes a shade stop she chose over pattern and edges', () => {
    const r = resolveArt(art(sheet({ a: 'planks:oak:0', b: 'metal:brass:4' }, ['aaaa', 'aaaa', 'bbbb'])), P);
    expect(at(r, 1, 0)?.colour).toBe(ramp('planks:oak')[0]);
    expect(at(r, 1, 0)?.tone).toBe(0);
    expect(at(r, 0, 2)?.colour).toBe(ramp('metal:brass')[4]);
    expect(at(r, 1, 0)?.ref).toBe('planks:oak');
  });

  it('rests on the lowest block of each column by default', () => {
    const r = resolveArt(art(sheet({ a: 'paint:ink' }, ['aaa', 'a.a', 'a..'])), P);
    expect(r.support.sort((a, b) => a - b)).toEqual([1 * 3 + 2, 2 * 3 + 0, 0 * 3 + 1].sort((a, b) => a - b));
  });

  it('rounds corners only where long edges meet', () => {
    const r = resolveArt(art(sheet({ w: 'wool:berry' }, Array(6).fill('w'.repeat(8)))), P);
    expect(at(r, 0, 0)).toBeNull();
    expect(at(r, 7, 5)).toBeNull();
    const small = resolveArt(art(sheet({ w: 'wool:berry' }, ['www', 'www', 'www'])), P);
    expect(small.cells.every(c => c !== null)).toBe(true);
  });

  it('continues a repeating sheet past its edges: no outline, no rounding', () => {
    const floor = sheet({ w: 'soil:loam' }, Array(4).fill('wwww'), { kind: 'repeat', x: [0, 4], y: [0, 4] });
    const r = resolveArt(art(floor), P, {}, { w: 12, h: 8 });
    expect(r.cells.every(c => c !== null)).toBe(true);
    const rp = ramp('soil:loam');
    expect(r.cells.some(c => c?.colour === rp[3] || c?.colour === rp[4])).toBe(false);
  });

  it('keeps paper flat', () => {
    const r = resolveArt(art(sheet({ k: 'torn:ivory', g: 'grid:mint' }, ['gggggg', 'gggggg', 'gggggg'])), P);
    expect(at(r, 0, 0)).not.toBeNull();
    expect(at(r, 1, 1)?.colour).toBe(P.materials.grid.colours.mint.base);
  });

  it('draws a seam where a connected type lies toward the light', () => {
    const rows = ['gggggggg', 'gggggggg', 'ssssssss', 'ssssssss', 'ssssssss'];
    const r = resolveArt(art(sheet({ g: 'grass:meadow', s: 'soil:loam' }, rows)), P);
    expect(at(r, 4, 2)?.colour).toBe(ramp('soil:loam')[1]);
    // no outline between them: grass bottom row is not shaded dark
    expect(at(r, 4, 1)?.colour).not.toBe(ramp('grass:meadow')[1]);
  });

  it('is identical wherever it is placed and on every run', () => {
    const a = art(sheet({ p: 'planks:oak' }, Array(9).fill('p'.repeat(20))));
    expect(resolveArt(a, P)).toEqual(resolveArt(a, P));
  });

  it('grows a rim and tears edges', () => {
    const pack: StylePack = P;
    const r = resolveArt(art(sheet({ t: 'torn:ivory' }, Array(6).fill('t'.repeat(12)))), pack);
    const edge = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(x => at(r, x, 0));
    expect(edge.some(c => c === null)).toBe(true);
    expect(edge.some(c => c?.colour === ramp('torn:ivory')[4])).toBe(true);
    expect(at(r, 5, 3)?.colour).toBe(P.materials.torn.colours.ivory.base);
  });

  it('stacks sheets: heights add, glass keeps the solid block beneath', () => {
    const a = art(sheet({ p: 'planks:oak' }, ['pppp']), sheet({ g: 'glass:clear', k: 'kraft:honey' }, ['gk..']));
    const r = resolveArt(a, P);
    expect(at(r, 0, 0)).toMatchObject({ ref: 'glass:clear', height: 4, opacity: 'glass' });
    expect(at(r, 0, 0)?.beneath?.ref).toBe('planks:oak');
    expect(at(r, 1, 0)).toMatchObject({ ref: 'kraft:honey', height: 4 });
    expect(at(r, 1, 0)?.beneath).toBeUndefined();
    expect(at(r, 3, 0)).toMatchObject({ ref: 'planks:oak', height: 3 });
  });

  it('reports unknown references and leaves them empty', () => {
    const r = resolveArt(art(sheet({ x: 'lava:hot', p: 'paint:ink' }, ['xp'])), P);
    expect(r.unknown).toEqual(['lava:hot']);
    expect(at(r, 0, 0)).toBeNull();
    expect(at(r, 1, 0)).not.toBeNull();
  });
});
