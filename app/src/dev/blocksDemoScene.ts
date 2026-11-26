/**
 * The block canvas demo scene (plan_block_world milestone 2): a dusk room
 * for design_block_world 0.3.0 acceptance 14 and 15. Pure data, so the
 * development page and the review renders draw the same room.
 */
import { art1, ellipse, rect, sheet, tile } from '../blocks/build.ts';
import { seedOf } from '../blocks/pattern.ts';
import type { Art } from '../blocks/types.ts';
import type { CanvasPiece, TextFrame } from '../render/blocks/BlockCanvas.tsx';

export const W = 106;
export const H = 96;

export interface DemoState {
  lamp: boolean;
  plantX: number;
  honey: number;
  sticker: boolean;
}
export const START: DemoState = { lamp: true, plantX: 76, honey: 6, sticker: false };

const hashArt = (a: Art) => seedOf(JSON.stringify(a)).toString(36);
const p = (id: string, a: Art, x: number, y: number, kind?: CanvasPiece['kind']): CanvasPiece => ({ id, hash: hashArt(a), art: a, x, y, kind });
/** Hung, pinned or seen through a window: it rests on nothing, so it casts no contact. */
const hung = (a: Art): Art => ({ ...a, support: [] });

function jar(level: number): Art {
  return {
    grain: 'block',
    base: [
      sheet(10, 11, (x, y) => (y >= 11 - level && x >= 1 && x <= 8 ? 'paint:honey' : null)),
      sheet(10, 11, (x, y) => (y === 0 ? (x >= 2 && x <= 7 ? 'leather:cognac' : null) : 'glass:honey')),
    ],
  };
}

/** A shade that widens downward: brass rim on top, a warm diffuser beneath. */
function lampShade(): Art {
  return hung({
    grain: 'block',
    base: [
      sheet(11, 5, (x, y) => {
        const inset = Math.max(0, 3 - y);
        if (x < inset || x > 10 - inset) return null;
        if (y === 4) return 'glow:honey:3';
        if (y === 3) return 'paint:cocoa:0'; // dark underside above the diffuser
        return x < 5 ? 'metal:brass:1' : 'metal:bronze:0';
      }),
    ],
  });
}

export function demoScene(s: DemoState): CanvasPiece[] {
  const out: CanvasPiece[] = [
    p('wall', art1(tile(W, 46, 'paint:inkblue:4')), 0, 0),
    // Window light on the floor is computed by the shader layer (§5.9), never painted:
    // a shade stop is material, not light (§4.2).
    p('floor', art1(tile(W, 26, 'planks:oak')), 0, 46),
    // a window at dusk
    p('frame', hung(art1(rect(30, 22, 'log:walnut'))), 8, 5),
    p('sky', hung(art1(sheet(26, 18, (_x, y) => (y < 6 ? 'paint:lilac' : y < 12 ? 'paint:blush' : 'paint:peach')))), 10, 7),
    p('cloud', hung(art1(ellipse(12, 4, 'cloud:pink'))), 13, 9),
    p('hills', hung(art1(sheet(26, 6, (x, y) => {
      const farRidge = 1 + Math.floor(Math.abs(x - 9) / 4);
      const nearRidge = 2 + Math.floor(Math.abs(x - 21) / 4);
      if (y >= nearRidge) return 'stone:slate:1';
      return y >= farRidge ? 'stone:rose:2' : null;
    }))), 10, 19),
    p('pane', hung(art1(rect(26, 18, 'glass:clear'))), 10, 7),
    p('mullion', hung(art1(rect(1, 18, 'log:walnut:1'))), 22, 7),
    p('shelf', art1(rect(34, 3, 'planks:walnut')), 62, 20),
    p('jar', jar(s.honey), 66, 9, 'tap-area'),
  ];
  if (s.lamp)
    out.push(
      p('lamp-rod', hung(art1(rect(1, 9, 'metal:bronze'))), 54, 0),
      p('lamp', lampShade(), 49, 9),
    );
  out.push(
    p('leg-a', art1(rect(3, 9, 'planks:walnut:0')), 7, 52),
    p('leg-b', art1(rect(3, 9, 'planks:walnut:0')), 54, 52),
    p('desk', art1(rect(60, 3, 'planks:walnut')), 4, 50),
    p('board', hung(art1(rect(30, 20, 'planks:walnut'))), 8, 31),
    p('note', hung(art1(rect(26, 16, 'dotted:vanilla'))), 10, 33),
    p('tape', hung(art1(rect(10, 3, 'washi:coral'))), 18, 31),
    p('board-b', hung(art1(rect(20, 14, 'planks:walnut'))), 39, 35),
    p('torn', hung(art1(rect(16, 10, 'torn:ivory'))), 41, 37),
    p('fern', art1(ellipse(16, 12, 'leaves:fern')), s.plantX, 30),
    p('pot', art1(sheet(12, 10, (x, y) => (y < 2 ? 'brick:clay' : x >= (y - 2) / 4 && x < 12 - (y - 2) / 4 ? 'brick:clay' : null))), s.plantX + 2, 40),
    p('rug', art1(rect(30, 8, 'wool:pine')), 66, 58),
    p('puddle', art1(ellipse(14, 5, 'water:pool')), 20, 62),
    // outside: a bank, falling water and its pool
    p('bank', art1(tile(W, 24, 'soil:loam')), 0, 72),
    p('grass', art1(tile(W, 2, 'grass:moss')), 0, 72),
    p('rock', art1(rect(14, 8, 'stone:granite')), 80, 74),
    p('fall', art1(rect(6, 12, 'stream:brook')), 84, 74),
    p('pool', art1(ellipse(30, 8, 'water:brook')), 72, 86),
  );
  if (s.sticker) out.push(p('sticker', hung(art1(rect(2, 6, 'paint:rose'))), 48, 39));
  return out.map(piece => {
    if (['sky', 'cloud', 'hills'].includes(piece.id)) return { ...piece, depth: 'far' };
    if (['leg-a', 'leg-b', 'desk', 'fern', 'pot'].includes(piece.id)) return { ...piece, depth: 'near' };
    return piece;
  });
}

/** Acceptance fixtures use the same materials, canvas and light as the dusk room. */
export function materialStudy(s: DemoState, hillsFar: boolean) {
  const pieces=demoScene(s).map(piece=>piece.id==='hills'?{...piece,depth:hillsFar?'far' as const:'mid' as const}:piece);
  pieces.push(p('curtain',hung(art1(sheet(14,20,(x)=>'cloth:rose:'+((x%6)<3?'1':'3')))),2,29),
    p('brass-study',art1(rect(8,6,'metal:brass')),57,44),
    p('wool-study',art1(rect(8,6,'wool:pine')),66,44),
    p('candle',art1(rect(2,3,'glow:candle')),64,41),
    // Expose the same hillside art directly beside the pane for a plane comparison.
    {...pieces.find(part=>part.id==='hills')!,id:'hill-study',x:76,y:2});
  return pieces;
}

export const todayStudy = [
  p('page',art1(tile(W,H,'planks:oak')),0,0),
  p('title',art1(rect(94,18,'dotted:vanilla')),6,5),
  p('focus',art1(rect(94,15,'plaster:custard')),6,27),
  ...['Walk outside','Water the fern','Read a chapter'].flatMap((_,i)=>[
    p('task-'+i,art1(rect(94,12,'torn:ivory')),6,47+15*i),
    p('check-'+i,art1(sheet(7,7,(x,y)=>x===0||y===0||x===6||y===6||(i===1&&(x===y||x===6-y))?'paint:ink':null)),13,49+15*i)]),
];
export const todayTexts:TextFrame[]=[
  {node:'title',text:'Today',x:12,y:8,w:82,h:12,colour:'ink',weight:'bold'},
  {node:'focus',text:'Right now · 2 tasks left',x:10,y:29,w:86,h:11,colour:'ink',size:13},
  ...['Walk outside','Water the fern · Done','Read a chapter'].map((text,i)=>({
    node:'task-'+i,text,x:23,y:48+15*i,w:70,h:10,colour:'ink',size:14
  })),
];

export const TEXTS: TextFrame[] = [
  { node: 'note', lit: 1, text: '草莓 · Berry', x: 10, y: 35, w: 26, h: 12, colour: 'ink', size: 12 },
  // pale words on pale paper: hard to read until revealed
  { node: 'torn', lit: 1, text: '128', x: 41, y: 39, w: 16, h: 6, colour: 'paper', size: 11 },
];
