/**
 * Her build (docs/ui/design_block_world.md §5.10.1), as pure logic: which
 * pages her patches touch, the order her patches give each node, when each
 * step starts, and the order the blocks of an art are laid in.
 */
import type { TreeNode } from '../template/ast';
import type { RoomUi, StructuralPatch } from './overlay';

/** Provisional pace (§7.3), in ms. */
export const BUILD = { step: 350, row: 20, art: 1200, total: 8000, minStep: 80 } as const;
/** How long one laid block takes to pop in. */
export const LAY_POP_MS = 140;

const PER_OP = 1000;
const PER_PATCH = 1000 * PER_OP;

function walk(node: TreeNode, visit: (n: TreeNode) => void) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

/** The nodes of a room that draw an art or a score, by its name. */
function usersOf(doc: Pick<RoomUi, 'pages'>, test: (n: TreeNode) => boolean): string[] {
  const out: string[] = [];
  for (const page of doc.pages) walk(page.tree, (n) => test(n) && out.push(n.id));
  return out;
}

const drawsArt = (name: string) => (n: TreeNode) => n.props?.art === name || n.props?.skin === name;
const playsScore = (name: string) => (n: TreeNode) => n.type === 'music' && n.props?.score === name;

/**
 * Each node's place in her build: the first op of her patches that touches
 * it; inside an added subtree, its order from the outside in. Ops that show
 * nothing (`on`, `script`, `room.set`, `page.rename`) give no place.
 */
export function buildRanks(patches: readonly StructuralPatch[], after: Pick<RoomUi, 'pages'>): Map<string, number> {
  const ranks = new Map<string, number>();
  const set = (id: string, rank: number) => {
    if (!ranks.has(id)) ranks.set(id, rank);
  };
  patches.forEach((patch, p) => {
    patch.ops.forEach((op, o) => {
      const base = p * PER_PATCH + o * PER_OP;
      switch (op.op) {
        case 'add':
        case 'page.add': {
          let k = 0;
          walk(op.node, (n) => set(n.id, base + Math.min(PER_OP - 1, k++)));
          break;
        }
        case 'remove':
        case 'move':
        case 'set':
        case 'bind':
        case 'text':
        case 'hide':
          set(op.node, base);
          break;
        case 'art.put':
          for (const id of usersOf(after, drawsArt(op.name))) set(id, base);
          break;
        case 'score.put':
          for (const id of usersOf(after, playsScore(op.name))) set(id, base);
          break;
        case 'wall.place':
        case 'wall.lift':
          for (const id of usersOf(after, playsScore(op.score))) set(id, base);
          break;
        default:
          break;
      }
    });
  });
  return ranks;
}

function pageOf(doc: Pick<RoomUi, 'pages'>): Map<string, string> {
  const at = new Map<string, string>();
  for (const page of doc.pages) walk(page.tree, (n) => at.set(n.id, page.name));
  return at;
}

/** The pages whose picture her patch may change, by name in the room after it. */
export function touchedPages(patch: StructuralPatch, before: Pick<RoomUi, 'pages'>, after: Pick<RoomUi, 'pages'>): Set<string> {
  const now = pageOf(after);
  const then = pageOf(before);
  const pages = new Set<string>();
  const node = (id: string) => {
    const page = now.get(id) ?? then.get(id);
    if (page) pages.add(page);
  };
  for (const op of patch.ops) {
    switch (op.op) {
      case 'add':
        node(op.parent);
        break;
      case 'page.add':
        pages.add(op.name);
        break;
      case 'remove':
      case 'move':
      case 'set':
      case 'bind':
      case 'text':
      case 'hide':
        node(op.node);
        if (op.op === 'move' && op.parent) node(op.parent);
        break;
      case 'art.put':
        for (const id of usersOf(after, drawsArt(op.name))) node(id);
        break;
      case 'score.put':
        for (const id of usersOf(after, playsScore(op.name))) node(id);
        break;
      case 'wall.place':
      case 'wall.lift':
        for (const id of usersOf(after, playsScore(op.score))) node(id);
        break;
      default:
        break;
    }
  }
  return pages;
}

/** When each of a build's steps starts, in ms from the build's start, and how fast its art is laid. */
export interface BuildTiming {
  /** By rank. */
  start: Map<number, number>;
  /** Ms a row (or column) of art. */
  row: number;
  /** The longest an art's sweep may take. */
  art: number;
  /** When the build ends. */
  end: number;
}

/**
 * The steps' times for the ranks present: a step every `BUILD.step` ms, and
 * an art's sweep at `BUILD.row` a row, at most `BUILD.art`. A build longer
 * than `BUILD.total` is played faster, down to `BUILD.minStep` a step; past
 * that, the last steps start together.
 */
export function buildTiming(ranks: Iterable<number>, longestSweep: number): BuildTiming {
  const order = [...new Set(ranks)].sort((a, b) => a - b);
  const sweep = Math.min(BUILD.art, longestSweep * BUILD.row);
  const natural = Math.max(0, order.length - 1) * BUILD.step + sweep + LAY_POP_MS;
  const f = natural > BUILD.total ? BUILD.total / natural : 1;
  const step = Math.max(BUILD.minStep, BUILD.step * f);
  const art = sweep * f;
  const last = Math.max(0, BUILD.total - art - LAY_POP_MS);
  const start = new Map(order.map((rank, i) => [rank, Math.min(i * step, last)]));
  const end = Math.max(0, ...start.values()) + art + LAY_POP_MS;
  return { start, row: BUILD.row * f, art, end };
}

/** A block of an art to lay, by its index in the art's raster, and its place in the sweep. */
export interface Laid {
  i: number;
  at: number;
}

/**
 * Which blocks of a drawing are laid, kept and lost when it becomes `after`.
 * New art (`before` absent or another size) lays every block. The sweep is
 * bottom up by rows, or left to right by columns; `at` counts the rows or
 * columns that hold a laid block, so empty ones take no time.
 */
export function layPlan(
  after: readonly (string | null)[],
  w: number,
  h: number,
  before?: { cells: readonly (string | null)[]; w: number; h: number },
  columns = false,
): { lay: Laid[]; keep: number[]; gone: number[]; sweeps: number } {
  const same = before && before.w === w && before.h === h;
  const keep: number[] = [];
  const gone: number[] = [];
  const changed: number[] = [];
  for (let i = 0; i < w * h; i++) {
    const now = after[i] ?? null;
    const then = same ? (before.cells[i] ?? null) : null;
    if (now !== null && now === then) keep.push(i);
    else {
      if (now !== null) changed.push(i);
      if (then !== null) gone.push(i);
    }
  }
  if (before && !same) for (let i = 0; i < before.w * before.h; i++) if (before.cells[i] != null) gone.push(i);
  const line = (i: number) => (columns ? i % w : h - 1 - Math.floor(i / w));
  const lines = [...new Set(changed.map(line))].sort((a, b) => a - b);
  const index = new Map(lines.map((l, k) => [l, k]));
  const lay = changed.map((i) => ({ i, at: index.get(line(i))! })).sort((a, b) => a.at - b.at || a.i - b.i);
  return { lay, keep, gone, sweeps: lines.length };
}
