/**
 * Renders GPT's water, glass and light studies (local_notes/art_reference/
 * warm_cabin/07–09) from block structures with the block core, for a
 * side-by-side comparison and the visual review (design_block_world §7.2).
 *
 *   node scripts/render-studies.ts [out-dir]     (default: ../local_notes/pixel_test/showcase)
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { WARM_CABIN as PACK } from '../src/blocks/packs/warmCabin.ts';
import { composite, type Placed, type Scene } from '../src/blocks/stageB.ts';
import type { BlockRef } from '../src/blocks/types.ts';
import { art1, ellipse, place, rect, sheet, tile, writePng } from './block-kit.ts';

const W = 54;
const H = 31;
const scene = (p: Placed[], ripple = 0): Scene => composite(p, W, H, PACK, { ripple });

// ---------------------------------------------------------------- water

function pond(phase: number): Scene {
  const ground = sheet(W, 16, (x, y): BlockRef => {
    const inPond = x >= 7 && x < 47;
    if (inPond) return y < 13 ? 'water:brook' : 'soil:loam';
    return y < 2 ? 'grass:meadow' : 'soil:loam';
  });
  return scene(
    [
      place(art1(tile(W, 16, 'paint:sky')), 0, 0),
      place(art1(ellipse(11, 3, 'cloud:cream')), 36, 2),
      place(art1(sheet(W, 5, (x, y) => (y >= Math.round(2 - 2 * Math.abs(Math.sin(x / 7))) ? 'grass:olive' : null))), 0, 10),
      place(art1(rect(2, 7, 'log:walnut')), 14, 8),
      place(art1(ellipse(13, 8, 'leaves:fern')), 9, 2),
      place(art1(ground), 0, 15, { phase }),
    ],
    phase,
  );
}

function puddle(): Scene {
  return scene([
    place(art1(tile(W, 18, 'plaster:custard')), 0, 0),
    place(art1(tile(W, 13, 'planks:oak')), 0, 18),
    place(art1(ellipse(14, 4, 'water:brook')), 20, 23),
  ]);
}

function tank(): Scene {
  // 8×5 fish: a forked tail, a body, a dark eye
  const fish = (c: BlockRef) =>
    sheet(8, 5, (x, y) => {
      if (x === 6 && y === 1) return 'paint:ink';
      if (x <= 1) return (x === 0 && (y === 0 || y === 4)) || (x === 1 && y >= 1 && y <= 3) ? c : null;
      if (x === 2) return y === 2 ? c : null;
      return Math.abs(y - 2) <= (x === 3 || x === 7 ? 1 : 2) ? c : null;
    });
  return scene([
    place(art1(tile(W, 24, 'plaster:shell')), 0, 0),
    place(art1(tile(W, 7, 'planks:walnut')), 0, 24),
    place(art1(sheet(3, 9, (x, y) => ((x + y) % 2 === 0 ? 'vine:jade' : null))), 16, 15),
    place(art1(sheet(3, 6, (x, y) => ((x + y) % 2 === 1 ? 'vine:fern' : null))), 35, 18),
    place(art1(fish('paint:coral')), 20, 13),
    place(art1(fish('paint:apricot')), 30, 17),
    place(art1(rect(28, 12, 'water:pool')), 13, 12),
    place(art1(rect(30, 16, 'glass:clear')), 12, 8),
  ]);
}

function tap(): Scene {
  return scene([
    place(art1(tile(W, H, 'brick:biscuit')), 0, 0),
    place(art1(rect(11, 3, 'metal:pewter')), 20, 7),
    place(art1(rect(4, 3, 'metal:pewter')), 28, 10),
    place(art1(rect(4, 10, 'stream:pool')), 28, 13),
    place(art1(sheet(26, 5, (x, y) => (y === 0 || x < 2 || x > 23 || y === 4 ? 'tile:porcelain' : 'tile:porcelain'))), 17, 24),
    place(art1(rect(22, 2, 'water:pool')), 19, 23),
  ]);
}

// ---------------------------------------------------------------- glass

function windowStudy(): Scene {
  const frame = sheet(28, 20, (x, y) => (x < 2 || x > 25 || y < 2 || y > 17 || x === 13 || x === 14 || y === 9 ? 'log:birch' : null));
  return scene([
    place(art1(tile(W, H, 'plaster:custard')), 0, 0),
    place(art1(rect(24, 16, 'paint:sky')), 15, 7),
    place(art1(ellipse(9, 4, 'cloud:cream')), 17, 9),
    place(art1(ellipse(7, 3, 'cloud:cream')), 31, 17),
    place(art1(sheet(24, 4, (x, y) => (y >= (x < 12 ? 1 : 2) ? 'paint:grass' : null))), 15, 19),
    place(art1(rect(24, 16, 'glass:aqua')), 15, 7),
    place(art1(frame), 13, 5),
    place(art1(rect(32, 2, 'planks:oak')), 11, 25),
  ]);
}

function jar(): Scene {
  // a lid, then shoulders one block in, then the body
  const glass = sheet(10, 12, (x, y) => (y === 0 ? (x >= 2 && x <= 7 ? 'planks:birch' : null) : y === 1 && (x === 0 || x === 9) ? null : 'glass:aqua'));
  return scene([
    place(art1(tile(W, 22, 'plaster:shell')), 0, 0),
    place(art1(tile(W, 9, 'planks:oak')), 0, 22),
    place(art1(rect(8, 5, 'paint:honey')), 24, 17),
    place(art1(glass), 23, 10),
  ]);
}

function rose(): Scene {
  return scene([place(art1(tile(W, H, 'cloth:lavender')), 0, 0), place(art1(rect(18, 16, 'glass:rose')), 18, 7)]);
}

function mist(): Scene {
  return scene([
    place(art1(tile(W, H, 'cloth:lavender')), 0, 0),
    // short, staggered segments rather than tidy steps
    place(art1(sheet(W, 16, (x, y) => (y >= [2, 0, 3, 1, 4, 1, 3, 0, 2, 4, 1, 3, 0, 2][Math.floor(x / 4) % 14] ? 'mist:seafoam' : null))), 0, 15),
  ]);
}

// ---------------------------------------------------------------- light

function lightStudy(on: boolean): Scene {
  // Five materials in a ring around the candle (cells 26–28 × 13–16, radius 6),
  // each with its near edge about 4 blocks away, on a low-chroma brown wall.
  const kettle = sheet(6, 5, (x, y) => (y === 0 ? (x >= 2 && x <= 3 ? 'metal:brass' : null) : x === 5 ? (y === 2 ? 'metal:brass' : null) : 'metal:brass'));
  const stool = sheet(5, 5, (x, y) => (y < 2 || x === 0 || x === 4 ? 'planks:maple' : null));
  return scene([
    place(art1(tile(W, 25, 'paint:cocoa')), 0, 0),
    place(art1(tile(W, 3, 'planks:oak')), 0, 25),
    place(art1(tile(W, 3, 'planks:walnut')), 0, 28),
    place(art1(rect(5, 5, 'tile:jade')), 25, 4),
    place(art1(rect(5, 5, 'ice:glacier')), 20, 5),
    place(art1(kettle), 17, 12),
    place(art1(rect(5, 5, 'wool:berry')), 32, 12),
    place(art1(stool), 25, 20),
    place(art1(rect(1, 8, 'metal:pewter')), 27, 17),
    place(art1(rect(3, 4, on ? 'glow:candle' : 'paint:cream')), 26, 13),
  ]);
}

// ---------------------------------------------------------------- output

const out = resolve(process.argv[2] ?? '../local_notes/pixel_test/showcase');
mkdirSync(out, { recursive: true });
const GAP = 3;
function sheetOf(name: string, scenes: Scene[]) {
  const cols = 2;
  const rows = Math.ceil(scenes.length / cols);
  writePng(
    resolve(out, name),
    scenes.map((s, i) => ({ scene: s, x: GAP + (i % cols) * (W + GAP), y: GAP + Math.floor(i / cols) * (H + GAP) })),
    GAP + cols * (W + GAP),
    GAP + rows * (H + GAP),
    8,
  );
  console.log('wrote', resolve(out, name));
}
sheetOf('07_water_ours.png', [pond(0), puddle(), tank(), tap(), pond(0), pond(1)]);
sheetOf('08_glass_ours.png', [windowStudy(), jar(), rose(), mist()]);
sheetOf('09_light_ours.png', [lightStudy(false), lightStudy(true)]);
