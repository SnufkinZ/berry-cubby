/**
 * The music wall as block art (docs/design_music.md §4.4), and the room
 * document as the engine and the renderer see it: each `music` node becomes
 * a tap area drawn as the wall, so layout, art and taps need nothing new.
 * The wall shows a few bars at a time; while its score plays, the renderer
 * draws the page that holds the now, and a column of light sweeps it.
 */
import type { Art, Sheet } from '../blocks/types';
import type { RoomUi } from '../blocks/overlay';
import type { TreeNode } from '../template/ast';
import { parseScore, playOrder, type Score } from './abc';
import { div, num } from './fraction';
import { INSTRUMENTS, isInstrument } from './instruments';
import { wallGrid, type WallGrid } from './wall';

/** A wall's size in blocks when its node has no cell to size it. */
export const WALL_DEFAULT = { w: 32, h: 12 };
/** The most bars a page of the wall shows. */
export const BARS_PER_PAGE = 4;
/** A flat leather: a textured stone backing showed pale facets between the notes. */
const BACKING = 'leather:cocoa';
const FRAME = 'planks:walnut';
const VOICE_CHARS = '01234567';

/** How a score lies on a wall of one size: its pages, and how a step and a row are drawn. */
export interface WallLayout {
  room?: string;
  score: string;
  text: string;
  parsed: Score;
  grid: WallGrid;
  /** The space inside the frame, in blocks. */
  cols: number;
  rows: number;
  /** Steps a column, rows a row, when squeezed; blocks a step, blocks a row, when grown. */
  x: number;
  y: number;
  gx: number;
  gy: number;
  /** Where the notes start inside the frame, set in the middle. */
  ox: number;
  oy: number;
  stepSeconds: number;
  /** Each page's steps, [from, to), repeats unfolded. */
  pages: [number, number][];
}

/** Lays a score out on a wall of `size` blocks, a few whole bars a page (§4.4). */
export function wallLayout(text: string, name: string, size: { w: number; h: number } = WALL_DEFAULT): WallLayout {
  const parsed = parseScore(text, name);
  const grid = wallGrid(parsed);
  const cols = Math.max(1, Math.floor(size.w) - 2);
  const rows = Math.max(1, Math.floor(size.h) - 2);
  const stepsOf = (f: { n: number; d: number }) => Math.round(num(div(f, grid.step)));
  // The bars as they play, from the voice that runs longest.
  const voice = parsed.voices.reduce<Score['voices'][number] | undefined>((best, v) =>
    !best || v.bars.length > best.bars.length ? v : best, undefined);
  const bounds = [0];
  for (const bar of voice ? playOrder(voice.bars) : []) bounds.push(bounds[bounds.length - 1] + stepsOf(bar.len));
  if (bounds[bounds.length - 1] < grid.columns) bounds.push(grid.columns);
  const barSteps = Math.max(1, stepsOf(parsed.meter));
  const perPage = Math.max(1, Math.min(BARS_PER_PAGE, Math.floor(cols / barSteps)));
  const pageSteps = perPage * barSteps;
  const x = pageSteps > cols ? Math.ceil(pageSteps / cols) : 1;
  const y = grid.rows > rows ? Math.ceil(grid.rows / rows) : 1;
  const gx = x > 1 ? 1 : Math.max(1, Math.floor(cols / pageSteps));
  const gy = y > 1 ? 1 : Math.max(1, Math.floor(rows / Math.max(1, grid.rows)));
  const pages: [number, number][] = [];
  for (let i = 0; i + 1 < bounds.length; i += perPage) pages.push([bounds[i], bounds[Math.min(i + perPage, bounds.length - 1)]]);
  if (!pages.length) pages.push([0, Math.max(1, grid.columns)]);
  return {
    score: name, text, parsed, grid, cols, rows, x, y, gx, gy,
    ox: Math.max(0, Math.floor((cols - Math.ceil(pageSteps / x) * gx) / 2)),
    oy: Math.max(0, Math.floor((rows - Math.ceil(grid.rows / y) * gy) / 2)),
    stepSeconds: num(grid.step) * parsed.secondsPerWhole,
    pages,
  };
}

/** The page that holds `seconds` into the score. */
export function wallPageAt(l: WallLayout, seconds: number): number {
  const step = seconds / l.stepSeconds;
  const i = l.pages.findIndex(([, to]) => step < to);
  return i < 0 ? l.pages.length - 1 : i;
}

/** Where the light stands at `seconds`, in blocks from the wall's left edge, on its page. */
export function wallLightX(l: WallLayout, seconds: number): number {
  const [from] = l.pages[wallPageAt(l, seconds)];
  return 1 + l.ox + ((seconds / l.stepSeconds - from) / l.x) * l.gx;
}

const drawnPages = new WeakMap<WallLayout, Map<number, Art>>();
/** One page of the wall: a frame, a dark backing, and each note a run of its instrument's block. */
export function wallPageArt(l: WallLayout, page: number): Art {
  let cache = drawnPages.get(l);
  if (!cache) drawnPages.set(l, (cache = new Map()));
  const known = cache.get(page);
  if (known) return known;
  const [from, to] = l.pages[Math.max(0, Math.min(page, l.pages.length - 1))];
  const cells = Array.from({ length: l.rows }, () => Array.from({ length: l.cols }, () => 'b'));
  for (const run of l.grid.runs) {
    if (run.to <= from || run.from >= to) continue;
    const ch = VOICE_CHARS[run.voice % VOICE_CHARS.length];
    const top = l.oy + Math.floor(run.row / l.y) * l.gy;
    const start = l.ox + Math.floor((Math.max(run.from, from) - from) / l.x) * l.gx;
    // Grown notes keep a gap before the next, so repeated notes stay apart; one going on past the page does not.
    const end = l.ox + Math.ceil((Math.min(run.to, to) - from) / l.x) * l.gx - (l.gx > 1 && run.to <= to ? 1 : 0);
    for (let r = top; r < top + l.gy && r < l.rows; r++)
      for (let c = start; c < Math.max(end, start + 1) && c < l.cols; c++) cells[r][c] = ch;
  }
  const legend: Record<string, string> = { f: FRAME, b: BACKING };
  l.parsed.voices.forEach((v, i) => {
    if (i < VOICE_CHARS.length) legend[VOICE_CHARS[i]] = isInstrument(v.instrument) ? INSTRUMENTS[v.instrument].block : BACKING;
  });
  const sheet: Sheet = {
    w: l.cols + 2,
    h: l.rows + 2,
    legend,
    rows: ['f'.repeat(l.cols + 2), ...cells.map((r) => 'f' + r.join('') + 'f'), 'f'.repeat(l.cols + 2)],
  };
  const art: Art = { grain: 'block', base: [sheet] };
  cache.set(page, art);
  layoutOfArt.set(art, l);
  return art;
}

/** The first page of a score's wall at a size: what the room's package holds. */
export const wallArt = (text: string, name: string, size: { w: number; h: number } = WALL_DEFAULT): Art =>
  wallPageArt(wallLayout(text, name, size), 0);

/** The art name a wall is drawn under, by score and size; no name she writes has a colon. */
export const wallArtName = (score: string, size: { w: number; h: number }) => `music:${score}:${size.w}x${size.h}`;

/** Wall art the platform drew, by hash: it is not stored with the room's own art. */
const drawn = new Map<string, Art>();
const layoutOfArt = new WeakMap<Art, WallLayout>();
const layoutByHash = new Map<string, WallLayout>();
export function rememberWallArt(hash: string, art: Art) {
  drawn.set(hash, art);
  const l = layoutOfArt.get(art);
  if (l) layoutByHash.set(hash, l);
}
export const wallArtByHash = (hash: string) => drawn.get(hash);
/** The layout of the wall whose first page has this hash. */
export const wallLayoutByHash = (hash: string) => layoutByHash.get(hash);
/** The walls drawn for a room, by the hash of their first page. */
export const wallLayoutsIn = (room: string) => [...layoutByHash].filter(([, l]) => l.room === room);

/** Music walls by room and node, for the tap that opens the music page and for the light. */
export interface Wall {
  score: string;
  title: string;
  layout: WallLayout;
}
const walls = new Map<string, Map<string, Wall>>();
/** The wall a node is; a rendered node's id starts with its page instance (`p/u.x.1`). */
export const wallAt = (room: string, node: string) => walls.get(room)?.get(node.slice(node.indexOf('/') + 1));

/** The document as the engine runs it: music nodes as tap areas drawn as their wall. */
export function expandMusic<T extends RoomUi>(room: string, document: T): T {
  const scores = document.scores ?? {};
  const found = new Map<string, Wall>();
  const arts: Record<string, Art> = {};
  const expand = (n: TreeNode): TreeNode => {
    if (n.type === 'music') {
      const score = typeof n.props?.score === 'string' ? n.props.score : '';
      const text = scores[score] ?? '';
      const size = n.cell ? { w: n.cell.w, h: n.cell.h } : WALL_DEFAULT;
      const artName = wallArtName(score, size);
      const layout = { ...wallLayout(text, score, size), room };
      arts[artName] ??= wallPageArt(layout, 0);
      found.set(n.id, { score, title: layout.parsed.title, layout });
      const { score: _, ...props } = n.props ?? {};
      // The tap area is the wall: its cell sizes it, and the art fills it.
      return { ...n, type: 'tap-area', props: { ...props, art: artName } };
    }
    return n.children ? { ...n, children: n.children.map(expand) } : n;
  };
  const pages = document.pages.map((p) => ({ ...p, tree: expand(p.tree) }));
  walls.set(room, found);
  if (!found.size) return document;
  return { ...document, pages, arts: { ...document.arts, ...arts } };
}
