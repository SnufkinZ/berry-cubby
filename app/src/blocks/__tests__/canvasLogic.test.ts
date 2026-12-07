import { art, rect, sheet, tile } from '../build';
import { addParticles, EFFECT_TYPES, MAX_PARTICLES, particleAt, spawn } from '../effects';
import { coverCells, hitAt, localBlock, revealAt, revealLook, type HitPiece, type TextBox } from '../hit';
import { WARM_CABIN as P } from '../packs/warmCabin';
import { makeSceneBuilder, playback, rates, schedule, sceneTiles, tickAt, type Piece } from '../playback';
import { resolveArt } from '../stageA';
import { composite } from '../stageB';
import { diffPieces, hop, popScale, squash } from '../transitions';

const piece = (id: string, ref: string, x: number, y: number, w = 4, h = 4): Piece => ({ id, hash: `${id}:${ref}:${w}x${h}`, art: art(rect(w, h, ref)), x, y });

describe('effects', () => {
  it('every official effect resolves its default colours in the pack', () => {
    for (const e of EFFECT_TYPES) expect(spawn(P, { type: e.id, at: { x: 0, y: 0 }, now: 0, seed: 1 }).length).toBe(e.count);
  });

  it('spawns deterministically for a seed', () => {
    const a = spawn(P, { type: 'confetti', at: { x: 5, y: 5 }, now: 0, seed: 7 });
    const b = spawn(P, { type: 'confetti', at: { x: 5, y: 5 }, now: 0, seed: 7 });
    expect(a).toEqual(b);
  });

  it('ignores what the type does not let a caller set', () => {
    const puff = spawn(P, { type: 'puff', at: { x: 0, y: 0 }, now: 0, seed: 1, direction: 90 });
    const up = spawn(P, { type: 'puff', at: { x: 0, y: 0 }, now: 0, seed: 1 });
    expect(puff).toEqual(up);
    expect(spawn(P, { type: 'nope', at: { x: 0, y: 0 }, now: 0, seed: 1 })).toEqual([]);
  });

  it('a puff from a piece keeps each block’s own colour', () => {
    const blocks = [{ x: 1, y: 1, rgb: 0x112233 }, { x: 2, y: 1, rgb: 0x445566 }];
    const ps = spawn(P, { type: 'puff', at: blocks, now: 0, seed: 1 });
    expect(new Set(ps.map(p => p.rgb))).toEqual(new Set([0x112233, 0x445566]));
  });

  it('moves smoothly under gravity and drag, and dies at the end of its life', () => {
    const p = { x0: 0, y0: 0, vx: 10, vy: 0, born: 0, life: 1000, rgb: 0, gravity: 10, drag: 0, shrink: true };
    expect(particleAt(p, 500)).toEqual({ x: 5, y: 1.25, size: 1 });
    expect(particleAt(p, 900)!.size).toBeCloseTo(0.3);
    expect(particleAt(p, 1000)).toBeNull();
    const dragged = particleAt({ ...p, drag: 2, gravity: 0 }, 500)!;
    expect(dragged.x).toBeCloseTo((10 * (1 - Math.exp(-1))) / 2);
  });

  it('keeps at most the particle limit, dropping the oldest', () => {
    const old = spawn(P, { type: 'confetti', at: { x: 0, y: 0 }, now: 0, seed: 1, count: 250 });
    const fresh = spawn(P, { type: 'confetti', at: { x: 0, y: 0 }, now: 10, seed: 2, count: 100 });
    const live = addParticles(old, fresh, 10);
    expect(live.length).toBe(MAX_PARTICLES);
    expect(live.slice(-100)).toEqual(fresh);
  });
});

describe('transitions', () => {
  const box = (id: string, x: number, artHash = 'a') => ({ id, art: artHash, x, y: 0, w: 2, h: 2 });
  it('finds additions, removals, moves and redraws by id and art hash', () => {
    const changes = diffPieces([box('a', 0), box('b', 0), box('c', 0)], [box('a', 0), box('b', 3), box('c', 0, 'new'), box('d', 0)]);
    expect(changes.map(c => `${c.kind}:${c.id}`)).toEqual(['move:b', 'redraw:c', 'add:d']);
    expect(diffPieces([box('a', 0)], []).map(c => c.kind)).toEqual(['remove']);
    expect(diffPieces([box('a', 0)], [box('a', 0)])).toEqual([]);
  });

  it('pops with an overshoot, squashes, and hops along an arc to land exactly', () => {
    expect(popScale(0)).toBe(0);
    expect(popScale(1)).toBe(1);
    expect(Math.max(...[0.5, 0.6, 0.7, 0.8].map(popScale))).toBeGreaterThan(1.05);
    expect(squash(1).sy).toBeLessThan(1);
    expect(hop(1, 10, 4)).toEqual({ x: 10, y: 4 });
    expect(hop(0.5, 10, 0).y).toBeLessThan(0);
  });
});

describe('hit testing and reveal', () => {
  const hp = (id: string, kind: HitPiece['kind'], x: number, y: number, w = 4, h = 4): HitPiece => ({
    id, kind, x, y, raster: resolveArt(art(rect(w, h, 'paint:cream')), P),
  });
  it('lets art pass taps through and puts me above her controls', () => {
    const pieces = [hp('btn', 'control', 0, 0), hp('sticker', 'art', 0, 0), hp('me', 'me', 2, 2), hp('area', 'tap-area', 2, 2)];
    expect(hitAt(pieces, 0, 0)!.id).toBe('btn');
    expect(hitAt(pieces, 3, 3)!.id).toBe('me');
    expect(hitAt(pieces, 20, 20)).toBeNull();
  });

  it('gives a small control its minimum hit box', () => {
    const pieces = [hp('btn', 'control', 10, 10, 2, 2)];
    expect(hitAt(pieces, 8, 8)).toBeNull();
    expect(hitAt(pieces, 8, 8, { btn: 3 })!.id).toBe('btn');
  });

  it('keeps only the covered digit masked, before and during reveal', () => {
    const sign = hp('sign', 'art', 0, 0, 10, 4);
    const sticker = hp('sticker', 'art', 3, 1, 1, 2);
    const text: TextBox = { node: 'sign', x: 1, y: 1, w: 8, h: 2, order: 0, colour: '#FFF4E3' };
    const pieces = [sign, sticker];
    expect(revealAt([text], pieces, 3, 1)).toEqual([text]);
    expect(revealAt([text], pieces, 0, 0)).toEqual([text]);
    expect(revealAt([text], pieces, 20, 20)).toEqual([]);
    expect(coverCells(text, pieces, 10, 4)).toEqual([13, 23]);
    expect(coverCells(text, [sign, { ...sign, id: 'full' }], 10, 4)).toHaveLength(16);
  });

  it('returns current-frame sheet and block or just coordinates in a hole', () => {
    const fill = rect(3, 1, 'paint:cream');
    const right = sheet(3, 1, x => x === 2 ? 'paint:rose' : null);
    const left = sheet(3, 1, x => x === 0 ? 'paint:sky' : null);
    const p: Piece = { id: 'area', x: 0, y: 0, hash: 'blink', art: {
      grain: 'block', base: [fill], frames: { fps: 6, sheets: [[left], [left, right]] },
    } };
    const b = makeSceneBuilder(P);
    const pb = playback([p], P, 3, 1, false, b);
    const box = { node: 'under', x: 0, y: 0, w: 3, h: 1, order: -1, colour: '#ffffff' } as TextBox;
    for (const [ms, cells] of [[0, [0]], [170, [0, 2]]] as const) {
      const hit: HitPiece = { ...p, kind: 'tap-area', raster: b.raster(p, pb.steps[tickAt(pb.ticks, pb.loop, ms)]) };
      expect(hitAt([hit], 1, 0)).toBe(hit);
      expect(localBlock(hit, 1, 0)).toEqual({ x: 1, y: 0 });
      expect(localBlock(hit, 0, 0)).toEqual({ x: 0, y: 0, sheet: 0, block: 'paint:sky' });
      expect(localBlock(hit, 2, 0)).toEqual(ms ? { x: 2, y: 0, sheet: 1, block: 'paint:rose' } : { x: 2, y: 0 });
      expect(coverCells(box, [hit], 3, 1)).toEqual(cells);
    }
  });

  it('outlines with the best pack text colour, and adds the plate when that falls short', () => {
    expect(revealLook(P, ['#FFF4E3']).plate).toBeUndefined();
    expect(revealLook(P, ['#FFF4E3', '#482638']).plate).toBe(P.reveal.plate);
  });
});

describe('playback', () => {
  it('reuses live rasters across page builders with the same art and render inputs', () => {
    const tick = schedule({ cycle: 0, ripple: 0, frames: {} })[0];
    const original = piece('panel', 'paint:cream', 0, 0);
    const raster = makeSceneBuilder(P, false, true).raster(original, tick);
    expect(makeSceneBuilder(P, false, true).raster({ ...original, x: 10 }, tick)).toBe(raster);
    expect(makeSceneBuilder(P, true, true).raster(original, tick)).not.toBe(raster);
    expect(makeSceneBuilder({ ...P }, false, true).raster(original, tick)).not.toBe(raster);
    expect(makeSceneBuilder(P, false, true).raster({ ...original, size: { w: 2, h: 2 } }, tick)).not.toBe(raster);
    const redrawn = { ...original, art: art(rect(4, 4, 'paint:rose')) };
    expect(makeSceneBuilder(P, false, true).raster(redrawn, tick)).not.toEqual(raster);
  });

  it('evicts old live rasters when the shared cache fills', () => {
    const tick = schedule({ cycle: 0, ripple: 0, frames: {} })[0];
    const builder = makeSceneBuilder(P, false, true);
    const oldest = piece('old', 'paint:cream', 0, 0, 1, 1);
    const raster = builder.raster(oldest, tick);
    for (let i = 0; i < 512; i++) builder.raster(piece(`new-${i}`, 'paint:cream', 0, 0, 1, 1), tick);
    const rebuilt = makeSceneBuilder(P, false, true).raster(oldest, tick);
    expect(rebuilt).toEqual(raster);
    expect(rebuilt).not.toBe(raster);
  });

  it.each([4, 6, 8, 12])('visits every frame at %i fps, including mixed-rate boundaries', fps => {
    const steps = schedule({ cycle: 8, ripple: 4, frames: { a: fps, b: 12 } });
    for (let i = 0; i < fps * 4; i++) {
      const at = i * 1000 / fps;
      expect(steps[tickAt(steps.map(s => s.at), 4000, at)].frames.a).toBe(i);
    }
  });

  it('reuses distant tile calculations across moves while matching whole-page composition', () => {
    const b = makeSceneBuilder(P);
    const floor = piece('floor', 'planks:oak', 0, 0, 128, 80);
    const lamp = piece('lamp', 'glow:candle', 29, 30, 2, 2);
    const waters = [piece('pool1', 'water:pool', 24, 28, 16, 12), piece('pool2', 'water:pool', 24, 40, 16, 12)];
    const glass = piece('pane', 'glass:clear', 29, 32, 7, 6);
    const fern = piece('plant', 'leaves:fern', 8, 18);
    const previous = [floor, fern, ...waters, glass, lamp];
    playback(previous, P, 128, 80, false, b);
    const distant = b.tileCache.get('96,32')!;
    const old = b.tileCache.get('0,0');
    const pieces = [floor, { ...fern, x: 30 }, ...waters, glass, { ...lamp, x: 34 }];
    const pb = playback(pieces, P, 128, 80, false, b);
    expect(b.tileCache.get('96,32')).toBe(distant);
    expect(distant.frames.size).toBe(1);
    expect(b.tileCache.get('0,0')).not.toBe(old);
    for (const i of [0, 1, 3, 8]) {
      const expected = sceneTiles(b.scene(pieces, 128, 80, pb.steps[i]));
      for (const [j, t] of pb.tiles.entries()) {
        expect(t.keys.length === 1 ? t.keys[0] : t.keys[i]).toBe(expected[j].key);
      }
    }
  });

  it('a still page has one tick; water and falling water step within the loop', () => {
    expect(schedule(rates([piece('a', 'planks:oak', 0, 0)], P))).toHaveLength(1);
    const r = rates([piece('w', 'water:pool', 0, 0), piece('s', 'stream:brook', 5, 0)], P);
    expect(r.cycle).toBe(8);
    expect(r.ripple).toBe(4);
    const ticks = schedule(r);
    expect(ticks.length).toBe(32);
    expect(schedule(r, true)).toHaveLength(1);
  });

  it('finds the tick showing at a time, looping', () => {
    expect(tickAt([0, 125, 250], 375, 0)).toBe(0);
    expect(tickAt([0, 125, 250], 375, 130)).toBe(1);
    expect(tickAt([0, 125, 250], 375, 400)).toBe(0);
  });

  it('splits a scene into tiles whose keys follow their pixels', () => {
    const floor = resolveArt(art(tile(40, 40, 'paint:cream')), P);
    const scene = composite([{ raster: floor, x: 0, y: 0 }], 70, 40, P);
    const tiles = sceneTiles(scene);
    expect(tiles.map(t => [t.tx, t.ty, t.w, t.h])).toEqual([[0, 0, 32, 32], [32, 0, 32, 32], [64, 0, 6, 32], [0, 32, 32, 8], [32, 32, 32, 8], [64, 32, 6, 8]]);
    expect(tiles[0].bytes[3]).toBe(255);
    expect(tiles[2].bytes[3]).toBe(0); // beyond the floor
  });

  it('keeps still tiles to one entry and cycles only the tiles that change', () => {
    const pb = playback([piece('bg', 'planks:oak', 0, 0, 64, 32), piece('s', 'stream:brook', 40, 4, 6, 20)], P, 64, 32);
    expect(pb.ticks.length).toBeGreaterThan(1);
    expect(pb.tiles[0].keys).toHaveLength(1);
    expect(pb.tiles[1].keys.length).toBe(pb.ticks.length);
  });
});
