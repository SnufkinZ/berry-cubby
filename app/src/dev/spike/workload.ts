export const WIDTH = 130;
export const HEIGHT = 260;
const TILE = 32;

export const palette = [
  0x00000000, 0x28231952, 0x382b2074, 0x382b2096,
  0xc98c5cff, 0xd79a68ff, 0xe2aa78ff, 0xba7d50ff,
  0x9c5550ff, 0xaa6057ff, 0xbf7365ff, 0xd59b86ff,
  0x819e6dff, 0x9ab67fff, 0xb6c98bff, 0x566b58ff,
  0x2e7684ff, 0x378c98ff, 0x49a6adff, 0x6cbfc3ff,
  0xfcce65ff, 0xffe2a1ff, 0xef8763ff, 0xf6f0dcff,
  0x181818ff, 0xf8f8f8ff,
];

export type Rect = { x: number; y: number; w: number; h: number };
export type Piece = Rect & { id: string; cells: Uint8Array };
export type Case = { id: string; layers: number; scroll?: boolean; rate?: number; size?: number };

export const cases: Case[] = [
  { id: 'S1-idle', layers: 1 }, { id: 'S1-scroll', layers: 1, scroll: true },
  ...[2, 4, 8, 16, 32].flatMap(layers => [
    { id: `S2-${layers}-idle`, layers }, { id: `S2-${layers}-scroll`, layers, scroll: true },
  ]),
  { id: 'S3', layers: 8, rate: 8 }, { id: 'S4', layers: 1, rate: 10 },
  ...[10, 20, 30].flatMap(rate => [20, 40, WIDTH].map(size => ({
    id: `S5-${rate}-${size === WIDTH ? 'full' : size}`, layers: 1, rate, size,
  }))),
  { id: 'S6', layers: 8 },
];

function noise(x: number, y: number, seed: number) {
  const hash = Math.imul(x + seed * 43, 0x45d9f3b) ^ Math.imul(y + seed, 0x119de1f3);
  return ((hash ^ (hash >>> 16)) >>> 0) % 4;
}

function piece(id: string, rect: Rect, color: (x: number, y: number) => number): Piece {
  const cells = new Uint8Array(rect.w * rect.h);
  for (let y = 0; y < rect.h; y++) {
    for (let x = 0; x < rect.w; x++) cells[y * rect.w + x] = color(x + rect.x, y + rect.y);
  }
  return { id, ...rect, cells };
}

const full = { x: 0, y: 0, w: WIDTH, h: HEIGHT };
const has = (r: Rect, x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const wood = (x: number, y: number, n: number) => 4 + noise(Math.floor(x / 6), y, n);

export function sheets(test: Case): Piece[] {
  const half = test.id.startsWith('S2');
  const occupied = new Uint8Array(WIDTH * HEIGHT);
  return Array.from({ length: test.layers }, (_, i) => {
    const rect = half
      ? { x: (i * 19) % 34, y: (i * 31) % 80, w: 95, h: 178 }
      : i === 0 ? full : { x: (i * 17) % 62, y: (i * 31) % 174, w: 43 + (i % 3) * 12, h: 44 + (i % 4) * 12 };
    const padded = { ...rect, w: Math.min(rect.w + 3, WIDTH - rect.x), h: Math.min(rect.h + 3, HEIGHT - rect.y) };
    const bounds = test.id === 'S3' || test.id === 'S6' ? full : padded;
    return piece(`sheet-${i}`, bounds, (x, y) => {
      const index = y * WIDTH + x;
      if (has(rect, x, y)) {
        occupied[index]++;
        const bx = x - rect.x;
        const by = y - rect.y;
        if (i % 3 === 0) return wood(bx, by, i);
        if (i % 3 === 1) return by % 6 === 0 || (bx + Math.floor(by / 6) * 5) % 10 === 0 ? 11 : 8 + noise(bx, by, i) % 3;
        return 12 + noise(Math.floor(bx / 3), Math.floor(by / 4), i);
      }
      if (occupied[index] === 0 || !has(padded, x, y)) return 0;
      const edge = Math.max(x - rect.x - rect.w + 1, y - rect.y - rect.h + 1);
      return 4 - edge;
    });
  });
}

export const paletteArea = { x: 0, y: 92, w: WIDTH, h: 78 };

export function patchRect(test: Case): Rect {
  if (test.id === 'S4') return paletteArea;
  if (test.size === WIDTH) return full;
  const size = test.size ?? 20;
  return { x: 24, y: 66, w: size, h: size };
}

export function tiles(rect: Rect): Piece[] {
  const pieces: Piece[] = [];
  for (let y = rect.y; y < rect.y + rect.h; y += TILE) {
    for (let x = rect.x; x < rect.x + rect.w; x += TILE) {
      pieces.push(piece(`tile-${x}-${y}`, { x, y, w: Math.min(TILE, rect.x + rect.w - x), h: Math.min(TILE, rect.y + rect.h - y) }, () => 0));
    }
  }
  return pieces;
}

export function cyclePatch(target: Piece, step: number): Piece {
  return piece(target.id, target, (x, y) => 16 + ((noise(x + Math.floor(y / 4), Math.floor(y / 3), 19) + step) % 4));
}

export function applyPatch(target: Piece, rect: Rect, payload: string): Piece {
  return piece(target.id, target, (x, y) => payload.charCodeAt((y - rect.y) * rect.w + x - rect.x) - 65);
}

export function sprites(index: number): Piece[] {
  const x = 6 + (index % 5) * 24;
  const y = 7 + Math.floor(index / 5) * 40;
  return Array.from({ length: 8 }, (_, frame) => {
    const sway = [0, 1, 2, 1, 0, -1, -2, -1][frame];
    return piece(`sprite-${index}`, { x, y, w: 12, h: 16 }, (xx, yy) => {
      const dx = xx - x;
      const dy = yy - y;
      if (dy >= 11 && dx >= 2 && dx <= 9) return 8 + (dx + dy) % 3;
      const center = 6 + Math.round(sway * (11 - dy) / 11);
      if (index % 3 === 0) return dy > 5 && Math.abs(dx - center) <= 1 ? 20 + ((dy + frame) % 3) : 0;
      if (dx === center || (dy % 3 !== 0 && Math.abs(dx - center) <= 3 && dy > 2)) return 12 + (dx + dy + frame) % 4;
      return 0;
    });
  });
}
