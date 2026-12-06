/**
 * The music wall as block art (docs/design_music.md §4.4), and the room
 * document as the engine and the renderer see it: each `music` node becomes
 * a tap area drawn as the wall, so layout, art and taps need nothing new.
 */
import type { Art, Sheet } from '../blocks/types';
import type { RoomUi } from '../blocks/overlay';
import type { TreeNode } from '../template/ast';
import { parseScore } from './abc';
import { INSTRUMENTS, isInstrument } from './instruments';
import { squeeze, wallGrid } from './wall';

/** A wall's size in blocks when its node has no cell to size it. */
export const WALL_DEFAULT = { w: 32, h: 12 };
const BACKING = 'stone:onyx';
const FRAME = 'planks:walnut';
const VOICE_CHARS = '01234567';

/**
 * The art a score's wall draws at a size in blocks (§4.4): a frame, a dark
 * backing, and each note a run of its instrument's block, squeezed by whole
 * factors into the space inside the frame, or grown by whole factors when
 * there is room, and set in the middle of it.
 */
export function wallArt(text: string, name: string, size: { w: number; h: number } = WALL_DEFAULT): Art {
  const score = parseScore(text, name);
  const grid = wallGrid(score);
  const cols = Math.max(1, Math.floor(size.w) - 2);
  const rows = Math.max(1, Math.floor(size.h) - 2);
  const { x, y } = squeeze(grid, cols, rows);
  const gx = x > 1 ? 1 : Math.max(1, Math.floor(cols / Math.max(1, grid.columns)));
  const gy = y > 1 ? 1 : Math.max(1, Math.floor(rows / Math.max(1, grid.rows)));
  const ox = Math.max(0, Math.floor((cols - Math.ceil(grid.columns / x) * gx) / 2));
  const oy = Math.max(0, Math.floor((rows - Math.ceil(grid.rows / y) * gy) / 2));
  const cells = Array.from({ length: rows }, () => Array.from({ length: cols }, () => 'b'));
  for (const run of grid.runs) {
    const ch = VOICE_CHARS[run.voice % VOICE_CHARS.length];
    const top = oy + Math.floor(run.row / y) * gy;
    // Grown notes keep a gap before the next, so repeated notes stay apart.
    const from = ox + Math.floor(run.from / x) * gx;
    const to = ox + Math.ceil(run.to / x) * gx - (gx > 1 ? 1 : 0);
    for (let r = top; r < top + gy && r < rows; r++)
      for (let c = from; c < Math.max(to, from + 1) && c < cols; c++) cells[r][c] = ch;
  }
  const legend: Record<string, string> = { f: FRAME, b: BACKING };
  score.voices.forEach((v, i) => {
    if (i < VOICE_CHARS.length) legend[VOICE_CHARS[i]] = isInstrument(v.instrument) ? INSTRUMENTS[v.instrument].block : BACKING;
  });
  const sheet: Sheet = {
    w: cols + 2,
    h: rows + 2,
    legend,
    rows: ['f'.repeat(cols + 2), ...cells.map((r) => 'f' + r.join('') + 'f'), 'f'.repeat(cols + 2)],
  };
  return { grain: 'block', base: [sheet] };
}

/** The art name a wall is drawn under, by score and size; no name she writes has a colon. */
export const wallArtName = (score: string, size: { w: number; h: number }) => `music:${score}:${size.w}x${size.h}`;

/** Wall art the platform drew, by hash: it is not stored with the room's own art. */
const drawn = new Map<string, Art>();
export const rememberWallArt = (hash: string, art: Art) => void drawn.set(hash, art);
export const wallArtByHash = (hash: string) => drawn.get(hash);

/** Music walls by room and node, for the tap that opens the score sheet. */
const walls = new Map<string, Map<string, { score: string; title: string }>>();
/** The wall a node is; a rendered node's id starts with its page instance (`p/u.x.1`). */
export const wallAt = (room: string, node: string) => walls.get(room)?.get(node.slice(node.indexOf('/') + 1));

/** The document as the engine runs it: music nodes as tap areas drawn as their wall. */
export function expandMusic<T extends RoomUi>(room: string, document: T): T {
  const scores = document.scores ?? {};
  const found = new Map<string, { score: string; title: string }>();
  const arts: Record<string, Art> = {};
  const expand = (n: TreeNode): TreeNode => {
    if (n.type === 'music') {
      const score = typeof n.props?.score === 'string' ? n.props.score : '';
      const text = scores[score] ?? '';
      const size = n.cell ? { w: n.cell.w, h: n.cell.h } : WALL_DEFAULT;
      const artName = wallArtName(score, size);
      arts[artName] ??= wallArt(text, score, size);
      found.set(n.id, { score, title: parseScore(text, score).title });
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
