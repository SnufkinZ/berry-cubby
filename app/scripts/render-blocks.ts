/**
 * Renders a material showcase and a sample scene with the block core
 * (src/blocks), for the independent visual review (design_block_world §7.2).
 *
 *   node scripts/render-blocks.ts [out-dir]     (default: ../local_notes/pixel_test/showcase)
 *
 * Writes showcase.html: canvases drawn at the device's real block size
 * (floor(3 × devicePixelRatio) pixels) and zoomed, nearest-neighbour.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BLOCK_TYPES } from '../src/blocks/catalog.ts';
import { WARM_CABIN as PACK } from '../src/blocks/packs/warmCabin.ts';
import { composite, type Placed, type Scene } from '../src/blocks/stageB.ts';
import type { BlockRef } from '../src/blocks/types.ts';
import { art1, ellipse, place, rect, sheet, tile, writePng } from './block-kit.ts';

/** One object per material, showing what it is for. */
function objectFor(id: string, d: BlockRef): Placed[] {
  const c = (name: string) => `${id}:${name}`;
  switch (id) {
    case 'grass':
      return [place(art1(sheet(20, 12, (_x, y) => (y < 4 ? d : 'soil:loam'))), 1, 0)];
    case 'log':
      return [place(art1(rect(7, 14, d)), 7, 0)];
    case 'leaves':
    case 'cloud':
      return [place(art1(ellipse(20, 12, d)), 1, 0)];
    case 'flower':
      return [
        place(art1(sheet(9, 13, (x, y) => (y > 5 && x === 4 ? 'vine:ivy' : y > 8 && (x === 3 || x === 5) && y % 2 ? 'vine:ivy' : null))), 6, 1),
        place(art1(sheet(7, 7, (x, y) => (Math.abs(x - 3) + Math.abs(y - 3) <= 3 ? (x === 3 && y === 3 ? c('butter') : d) : null))), 7, 0),
      ];
    case 'vine': {
      // a one-block stem that sways, with a leaf every 3–4 blocks, alternating sides
      const stem = (y: number) => 9 + Math.round(2 * Math.sin(y / 3));
      return [place(art1(sheet(20, 14, (x, y) => (x === stem(y) || (y % 4 === 1 && x === stem(y) + (y % 8 === 1 ? 1 : -1)) ? d : null))), 1, 0)];
    }
    case 'glass':
      return [place(art1(rect(20, 12, 'kraft:honey')), 1, 0), place(art1(rect(12, 10, d)), 5, 2)];
    case 'water':
      return [place(art1(rect(22, 12, 'sand:dune')), 0, 0), place(art1(rect(16, 7, d)), 3, 2)];
    case 'fire':
      return [
        place(art1(rect(14, 3, 'log:walnut')), 4, 9),
        place(art1(sheet(10, 9, (x, y) => (Math.abs(x - 4.5) < (y + 1) / 2 ? (y > 5 ? c('amber') : d) : null))), 6, 0),
      ];
    case 'glow':
      return [place(art1(rect(2, 8, 'metal:pewter')), 10, 5), place(art1(rect(6, 5, d)), 8, 0)];
    case 'mist':
    case 'washi':
      return [place(art1(rect(18, 12, 'grid:cream')), 2, 0), place(art1(rect(20, 3, d)), 1, 4)];
    case 'rim': {
      const heart = (x: number, y: number) => {
        const u = (x - 9) / 7;
        const v = (6 - y) / 7;
        return (u * u + v * v - 0.5) ** 3 - u * u * v * v * v < 0;
      };
      return [place(art1(sheet(19, 13, (x, y) => (heart(x, y) ? 'paint:poppy' : [-1, 0, 1].some(a => [-1, 0, 1].some(b => heart(x + a, y + b))) ? d : null))), 2, 0)];
    }
    case 'paint': {
      const t = BLOCK_TYPES.find(b => b.id === 'paint')!;
      return [place(art1(sheet(22, 12, (x, y) => t.colours[Math.floor(x / 3) + 7 * Math.floor(y / 3)] ? `paint:${t.colours[Math.floor(x / 3) + 7 * Math.floor(y / 3)]}` : null)), 0, 0)];
    }
    default:
      return [place(art1(rect(20, 12, d)), 1, 0)];
  }
}

const CARD = { w: 26, h: 22 };
const FLOOR: BlockRef = 'felt:steel';

function card(id: string): Scene {
  const t = BLOCK_TYPES.find(b => b.id === id)!;
  const d = `${id}:${t.colours[0]}`;
  const floor = place(art1(tile(CARD.w, CARD.h, FLOOR)), 0, 0);
  const obj = objectFor(id, d).map(p => ({ ...p, x: p.x + 2, y: p.y + 2 }));
  const swatches = t.id === 'paint' ? [] : t.colours.map((c, i) => place(art1(rect(3, 3, `${id}:${c}`)), 1 + i * 3, 18));
  return composite([floor, ...obj, ...swatches], CARD.w, CARD.h, PACK);
}

/** A small room at the narrowest column width: wall, window, shelf, desk, note, jar, lamp, plant. */
function room(): Scene {
  const W = 106;
  const H = 72;
  const P: Placed[] = [
    place(art1(tile(W, 46, 'plaster:custard')), 0, 0),
    place(art1(tile(W, 26, 'planks:oak')), 0, 46),
    // window: frame, sky glass, a cloud behind it
    place(art1(rect(30, 22, 'log:birch')), 8, 5),
    place(art1(rect(26, 18, 'paint:sky')), 10, 7),
    place(art1(ellipse(12, 5, 'cloud:cream')), 13, 10),
    place(art1(rect(26, 18, 'glass:clear')), 10, 7),
    // shelf with a glass jar of honey
    place(art1(rect(34, 3, 'planks:walnut')), 62, 20),
    place(art1(sheet(10, 11, (x, y) => (y >= 5 && x >= 1 && x <= 8 ? 'paint:honey' : null))), 66, 9),
    place(art1(sheet(10, 11, (x, y) => (y === 0 ? (x >= 2 && x <= 7 ? 'leather:cognac' : null) : 'glass:honey'))), 66, 9),
    // a hanging lamp
    place(art1(rect(1, 10, 'metal:brass')), 52, 0),
    place(art1(rect(5, 1, 'metal:bronze')), 50, 9),
    place(art1(sheet(7, 4, (x, y) => (y === 0 && (x === 0 || x === 6) ? null : 'glow:candle'))), 49, 10),
    // desk and a note with washi tape
    // a desk: a 3-block top on two legs
    place(art1(rect(3, 9, 'planks:walnut')), 7, 52),
    place(art1(rect(3, 9, 'planks:walnut')), 54, 52),
    place(art1(rect(60, 3, 'planks:walnut')), 4, 50),
    // paper pinned on dark wood backing boards, so it reads against the light wall
    place(art1(rect(30, 20, 'planks:walnut')), 8, 31),
    place(art1(rect(26, 16, 'dotted:vanilla')), 10, 33),
    place(art1(rect(10, 3, 'washi:coral')), 18, 31),
    place(art1(rect(20, 14, 'planks:walnut')), 39, 35),
    place(art1(rect(16, 10, 'torn:ivory')), 41, 37),
    // a plant in a pot
    place(art1(ellipse(16, 12, 'leaves:fern')), 76, 30),
    place(art1(sheet(12, 10, (x, y) => (y < 2 ? 'brick:clay' : x >= (y - 2) / 4 && x < 12 - (y - 2) / 4 ? 'brick:clay' : null))), 78, 40),
    // a rug and a puddle
    place(art1(rect(30, 8, 'wool:berry')), 66, 58),
    place(art1(ellipse(14, 5, 'water:pool')), 20, 62),
  ];
  return composite(P, W, H, PACK);
}


const out = resolve(process.argv[2] ?? '../local_notes/pixel_test/showcase');
mkdirSync(out, { recursive: true });
const enc = (s: Scene) => ({ w: s.w, h: s.h, c: s.colour.map(c => (c ? c.slice(1) : '')) });
const cards = BLOCK_TYPES.map(t => ({ id: t.id, scene: enc(card(t.id)) }));
const roomScene = room();
const data = { cards, room: enc(roomScene) };
writePng(resolve(out, 'room.png'), [{ scene: roomScene, x: 0, y: 0 }], roomScene.w, roomScene.h, 6);
const PER = 7;
writePng(
  resolve(out, 'materials.png'),
  BLOCK_TYPES.map((t, i) => ({ scene: card(t.id), x: (i % PER) * (CARD.w + 2), y: Math.floor(i / PER) * (CARD.h + 2) })),
  PER * (CARD.w + 2), Math.ceil(BLOCK_TYPES.length / PER) * (CARD.h + 2), 5,
);
const REF = 'file:///D:/Project/private_secretary/local_notes/art_reference/warm_cabin/';

writeFileSync(
  resolve(out, 'showcase.html'),
  `<!doctype html><meta charset="utf-8"><title>Block core showcase</title>
<style>
body{margin:16px;background:#2b2530;color:#f4ead8;font:13px system-ui}
h2{font-weight:600;margin:24px 0 8px}
.grid{display:flex;flex-wrap:wrap;gap:12px}
.card{display:flex;flex-direction:column;gap:4px}
canvas{image-rendering:pixelated;display:block}
.row{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap}
img{max-width:600px;image-rendering:pixelated}
</style>
<h2>Room at the narrowest column (106 blocks) — real block size, then 3× zoom</h2>
<div class="row"><canvas id="room1"></canvas><canvas id="room3"></canvas><img src="${REF}scene_room.png" title="GPT reference"></div>
<h2>Materials (default colour, 8 colours below) — 2× zoom</h2>
<div class="grid" id="cards"></div>
<h2>GPT reference sheets</h2>
<div class="row">${['01_natural', '02_built', '03_soft', '04_paper', '05_paint', '06_special'].map(n => `<img src="${REF}${n}.png">`).join('')}</div>
<script>
const D=${JSON.stringify(data)};
const dpr=window.devicePixelRatio||1, B=Math.max(1,Math.floor(3*dpr+1e-9));
function draw(cv,s,zoom){const px=B*zoom;cv.width=s.w*px;cv.height=s.h*px;cv.style.width=cv.width/dpr+'px';
const g=cv.getContext('2d');g.fillStyle='#2b2530';g.fillRect(0,0,cv.width,cv.height);
s.c.forEach((c,i)=>{if(!c)return;g.fillStyle='#'+c;g.fillRect((i%s.w)*px,Math.floor(i/s.w)*px,px,px)})}
draw(document.getElementById('room1'),D.room,1);draw(document.getElementById('room3'),D.room,3);
const host=document.getElementById('cards');
for(const k of D.cards){const d=document.createElement('div');d.className='card';const cv=document.createElement('canvas');
draw(cv,k.scene,2);d.append(cv,Object.assign(document.createElement('span'),{textContent:k.id}));host.append(d)}
</script>`,
);
console.log('wrote', resolve(out, 'showcase.html'));
