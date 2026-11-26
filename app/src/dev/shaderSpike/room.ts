import { art1, ellipse, rect, sheet, tile } from '../../blocks/build';

import { seedOf } from '../../blocks/pattern';
import type { Art } from '../../blocks/types';
import type { CanvasPiece, TextFrame } from '../../render/blocks/BlockCanvas';

export const W = 106;
export const H = 96;

const hashArt = (a: Art) => seedOf(JSON.stringify(a)).toString(36);
const p = (id: string, a: Art, x: number, y: number, kind?: CanvasPiece['kind']): CanvasPiece => ({ id, hash: hashArt(a), art: a, x, y, kind });

function jar(level: number): Art {
  return {
    grain: 'block',
    base: [
      sheet(10, 11, (x, y) => (y >= 11 - level && x >= 1 && x <= 8 ? 'paint:honey' : null)),
      sheet(10, 11, (x, y) => (y === 0 ? (x >= 2 && x <= 7 ? 'leather:cognac' : null) : 'glass:honey')),
    ],
  };
}

function scene(s: { lamp: boolean; plantX: number; honey: number; sticker: boolean }): CanvasPiece[] {
  const out: CanvasPiece[] = [
    p('wall', art1(tile(W, 46, 'plaster:custard')), 0, 0),
    p('floor', art1(tile(W, 26, 'planks:oak')), 0, 46),
    p('frame', art1(rect(30, 22, 'log:birch')), 8, 5),
    p('sky', art1(rect(26, 18, 'paint:sky')), 10, 7),
    p('cloud', art1(ellipse(12, 5, 'cloud:cream')), 13, 10),
    p('hills', art1(sheet(26, 8, (x, y) => y >= 3 + 2 * Math.sin(x / 4) ? 'grass:olive' : null)), 10, 17),
    p('pane', art1(rect(26, 18, 'glass:clear')), 10, 7),
    p('shelf', art1(rect(34, 3, 'planks:walnut')), 62, 20),
    p('jar', jar(s.honey), 66, 9, 'tap-area'),
  ];
  if (s.lamp)
    out.push(
      p('lamp-rod', art1(rect(1, 10, 'metal:brass')), 52, 0),
      p('lamp-cap', art1(rect(5, 1, 'metal:bronze')), 50, 9),
      p('lamp', art1(sheet(7, 4, (x, y) => (y === 0 && (x === 0 || x === 6) ? null : 'glow:candle'))), 49, 10),
    );
  out.push(
    p('leg-a', art1(rect(3, 9, 'planks:walnut')), 7, 52),
    p('leg-b', art1(rect(3, 9, 'planks:walnut')), 54, 52),
    p('desk', art1(rect(60, 3, 'planks:walnut')), 4, 50),
    p('board', art1(rect(30, 20, 'planks:walnut')), 8, 31),
    p('note', art1(rect(26, 16, 'dotted:vanilla')), 10, 33),
    p('tape', art1(rect(10, 3, 'washi:coral')), 18, 31),
    p('board-b', art1(rect(20, 14, 'planks:walnut')), 39, 35),
    p('torn', art1(rect(16, 10, 'torn:ivory')), 41, 37),
    p('fern', art1(ellipse(16, 12, 'leaves:fern')), s.plantX, 30),
    p('pot', art1(sheet(12, 10, (x, y) => (y < 2 ? 'brick:clay' : x >= (y - 2) / 4 && x < 12 - (y - 2) / 4 ? 'brick:clay' : null))), s.plantX + 2, 40),
    p('rug', art1(rect(30, 8, 'wool:berry')), 66, 58),
    p('puddle', art1(ellipse(14, 5, 'water:pool')), 20, 62),
    // outside: a bank, falling water and its pool
    p('bank', art1(tile(W, 24, 'soil:loam')), 0, 72),
    p('grass', art1(tile(W, 2, 'grass:meadow')), 0, 72),
    p('rock', art1(rect(14, 8, 'stone:granite')), 80, 74),
    p('fall', art1(rect(6, 12, 'stream:brook')), 84, 74),
    p('pool', art1(ellipse(30, 8, 'water:brook')), 72, 86),
  );
  if (s.sticker) out.push(p('sticker', art1(rect(2, 6, 'paint:rose')), 48, 39));
  out.push(p('brass', art1(ellipse(13, 9, 'metal:brass')), 57, 41),
    p('foot', art1(rect(9, 2, 'metal:bronze')), 59, 49),
    p('wick', art1(rect(2, 2, 'glow:rose')), 91, 18));
  return out;
}

export const TEXTS: TextFrame[] = [
  { node: 'note', text: '草莓 · Berry', x: 10, y: 35, w: 26, h: 12, colour: 'ink', size: 12 },
  // pale words on pale paper: hard to read until revealed
  { node: 'torn', text: '128', x: 41, y: 39, w: 16, h: 6, colour: 'paper', size: 11 },
];


const fixture = scene({ lamp: true, plantX: 76, honey: 6, sticker: false });
export const START = { x: 52, y: 12 };
const fixedPieces = fixture.filter(piece => !piece.id.startsWith('lamp'));
const lamp = fixture.filter(piece => piece.id.startsWith('lamp'));
export function placedRoom(x: number, y: number): CanvasPiece[] {
  return [...fixedPieces, ...lamp.map(piece => ({
    ...piece, x: piece.x + x - START.x, y: piece.y + y - START.y,
  }))];
}
