/**
 * Stage A: art → local raster (docs/ui/design_block_world.md §4.4, §5.1).
 * Picks the variant's sheets, fits them to a size, resolves every block to
 * one pack colour (pattern, then edges and joins), applies the placement
 * rules (rim, torn edge, overlay, rounded corners) and stacks the sheets.
 * Independent of where the art is placed.
 */
import { resolveRef, type ResolvedRef } from './catalog.ts';
import { tone } from './colour.ts';
import { patternOffset, seedOf, hash } from './pattern.ts';
import { activeProps } from './registry.ts';
import type { Art, BlockRef, RGB, Sheet, State, StylePack } from './types.ts';

export interface RasterCell {
  /** Index in the active variant stack, including transparent sheets. */
  sheet: number;
  ref: BlockRef;
  colour: RGB;
  /** The ramp index the colour came from, for lifts in stage B. */
  tone: number;
  /** Summed thickness of every sheet covering this cell inside the art. */
  height: number;
  opacity: 'solid' | 'glass' | 'mist';
  light: number;
  surface: 'matte' | 'glossy' | 'metal';
  reflect: boolean;
  /** A glass outline or glare cell: drawn at full cover, so the pane reads as glass. */
  opaque?: true;
  /** Under glass or mist: the topmost solid block beneath it in the same art. */
  beneath?: { ref: BlockRef; colour: RGB; height: number };
}

export interface Raster {
  w: number;
  h: number;
  /** Row-major, null where empty. */
  cells: (RasterCell | null)[];
  /** The sum of the active states' offsets, in blocks. */
  offset: { x: number; y: number };
  /** References that did not resolve; those cells stay empty. */
  unknown: string[];
  /** Raster cells it rests on: the block just below each darkens by contact in stage B (§4.4, §5.1). */
  support: number[];
}

export interface Variant {
  states?: ReadonlySet<State>;
  value?: number;
  frame?: number;
  /** Palette cycling step. */
  phase?: number;
}

const STATE_ORDER: State[] = ['checked', 'selected', 'disabled', 'pressed', 'focus'];

/** The variant composition order of §4.4: base or step, frame, then states. */
export function selectSheets(art: Art, v: Variant = {}): { sheets: Sheet[]; offset: { x: number; y: number } } {
  let sheets = art.base;
  if (art.steps && v.value !== undefined) {
    let pick = -1;
    art.steps.at.forEach((at, i) => {
      if (v.value! >= at) pick = i;
    });
    if (pick >= 0) sheets = art.steps.sheets[pick] ?? sheets;
  }
  if (art.frames && art.frames.sheets.length) {
    const f = art.frames.sheets[(v.frame ?? 0) % art.frames.sheets.length];
    if (f) sheets = f;
  }
  const offset = { x: 0, y: 0 };
  for (const s of STATE_ORDER) {
    const st = v.states?.has(s) ? art.states?.[s] : undefined;
    if (!st) continue;
    if (st.sheets) sheets = st.replace ? st.sheets : [...sheets, ...st.sheets];
    else if (st.replace) sheets = [];
    if (st.offset) {
      offset.x += st.offset.x;
      offset.y += st.offset.y;
    }
  }
  return { sheets, offset };
}

/** Maps a target coordinate to a source one, repeating [a, b). */
function mapAxis(x: number, target: number, src: number, a: number, b: number): number {
  if (x < a) return x;
  const tail = src - b;
  if (x >= target - tail) return src - (target - x);
  const span = b - a;
  return span > 0 ? a + ((x - a) % span) : Math.min(x, src - 1);
}

/** Fits a sheet to w×h blocks by its stretch rule. A fixed sheet keeps its size. */
export function fitSheet(sheet: Sheet, w: number, h: number): Sheet {
  const st = sheet.stretch;
  if (!st || st.kind === 'fixed' || (w === sheet.w && h === sheet.h)) return sheet;
  let ax: [number, number];
  let ay: [number, number];
  if (st.kind === 'nine') {
    ax = [st.left, sheet.w - st.right];
    ay = [st.top, sheet.h - st.bottom];
  } else {
    ax = st.x ?? [sheet.w, sheet.w];
    ay = st.y ?? [sheet.h, sheet.h];
  }
  const tw = st.kind === 'repeat' && !st.x ? sheet.w : w;
  const th = st.kind === 'repeat' && !st.y ? sheet.h : h;
  const rows: string[] = [];
  for (let y = 0; y < th; y++) {
    const sy = mapAxis(y, th, sheet.h, ay[0], ay[1]);
    const src = sheet.rows[sy] ?? '';
    let row = '';
    for (let x = 0; x < tw; x++) row += src[mapAxis(x, tw, sheet.w, ax[0], ax[1])] ?? '.';
    rows.push(row);
  }
  return { ...sheet, w: tw, h: th, rows };
}

type Grid = (ResolvedRef | null)[];

const N4: [number, number][] = [[0, -1], [-1, 0], [0, 1], [1, 0]];
const N8: [number, number][] = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

function readSheet(sheet: Sheet, unknown: Set<string>): Grid {
  const g: Grid = new Array(sheet.w * sheet.h).fill(null);
  const cache = new Map<string, ResolvedRef | null>();
  for (let y = 0; y < sheet.h; y++) {
    const row = sheet.rows[y] ?? '';
    for (let x = 0; x < sheet.w; x++) {
      const ch = row[x];
      if (ch === undefined || ch === '.' || ch === ' ') continue;
      let r = cache.get(ch);
      if (r === undefined) {
        const ref = sheet.legend[ch];
        r = ref ? resolveRef(ref) ?? null : null;
        if (!r) unknown.add(ref ?? ch);
        cache.set(ch, r);
      }
      g[y * sheet.w + x] = r;
    }
  }
  return g;
}

/** Grows rims around clusters of types that declare one (die-cut), inside the sheet. */
function growRims(g: Grid, w: number, h: number) {
  const add: [number, ResolvedRef][] = [];
  for (let i = 0; i < g.length; i++) {
    if (g[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    for (const [dx, dy] of N8) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const rim = g[ny * w + nx]?.type.placement?.rim;
      const r = rim ? resolveRef(rim.type) : undefined;
      if (r) {
        add.push([i, r]);
        break;
      }
    }
  }
  for (const [i, r] of add) g[i] = r;
}

export function resolveSheet(
  sheet: Sheet,
  pack: StylePack,
  phase = 0,
  unknown = new Set<string>(),
  materialOnly = false,
): Grid & { colours: (RGB | null)[]; tones: number[]; opaque: boolean[] } {
  const { w, h } = sheet;
  const g = readSheet(sheet, unknown);
  growRims(g, w, h);
  // A sheet that repeats along an axis continues past its edges there: a tiled
  // floor or wall has no outline at the page edge.
  const st = sheet.stretch;
  const wrapX = st?.kind === 'repeat' && !!st.x;
  const wrapY = st?.kind === 'repeat' && !!st.y;
  const index = (x: number, y: number): number => {
    if (wrapX) x = ((x % w) + w) % w;
    if (wrapY) y = ((y % h) + h) % h;
    return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x;
  };
  const at = (x: number, y: number) => {
    const i = index(x, y);
    return i < 0 ? null : g[i];
  };
  // The outline belongs to the whole sheet, whatever the material.
  const outline = g.slice();
  const filledO = (x: number, y: number) => {
    const i = index(x, y);
    return i >= 0 && !!outline[i];
  };

  // rounded corners: drop a corner block where two straight edges of 4+ blocks meet
  // (smaller pieces keep their corners, so a 3×3 block stays square)
  const drop = new Set<number>();
  const torn = new Set<number>();
  for (let i = 0; i < g.length; i++) {
    const r = g[i];
    if (!r) continue;
    const x = i % w;
    const y = (i - x) / w;
    const style = pack.materials[r.type.id];
    if (style?.edges?.round && !r.type.placement?.overlay) {
      const open = (cx: number, cy: number, dx: number, dy: number) => filledO(cx, cy) && !filledO(cx + dx, cy + dy);
      for (const [vx, vy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        if (
          open(x, y, vx, 0) && open(x, y, 0, vy) &&
          [1, 2, 3].every(k => open(x - k * vx, y, 0, vy) && open(x, y - k * vy, vx, 0))
        ) {
          drop.add(i);
          break;
        }
      }
    }
    if (r.type.placement?.edge === 'torn') {
      const edge = N4.some(([dx, dy]) => !filledO(x + dx, y + dy));
      if (edge) {
        if (hash(x, y, seedOf(r.type.id)) % 4 === 0) drop.add(i);
        else torn.add(i);
      }
    }
  }
  for (const i of drop) g[i] = null;

  // Each glass type's bounding box in the sheet, for glare from its lit corner.
  const boxes = new Map<string, { x0: number; y0: number; x1: number; y1: number }>();
  for (let i = 0; i < g.length; i++) {
    const r = g[i];
    if (!r || !pack.materials[r.type.id]?.glare) continue;
    const x = i % w;
    const y = (i - x) / w;
    const b = boxes.get(r.type.id);
    if (!b) boxes.set(r.type.id, { x0: x, y0: y, x1: x, y1: y });
    else Object.assign(b, { x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) });
  }

  const colours: (RGB | null)[] = new Array(g.length).fill(null);
  const tones: number[] = new Array(g.length).fill(2);
  const opaque: boolean[] = new Array(g.length).fill(false);
  for (let i = 0; i < g.length; i++) {
    const r = g[i];
    if (!r) continue;
    const x = i % w;
    const y = (i - x) / w;
    const style = pack.materials[r.type.id];
    const pc = style?.colours[r.colour];
    if (!pc) {
      unknown.add(r.ref);
      g[i] = null;
      continue;
    }
    if (r.stop !== undefined) {
      // a shade she chose is material: it wins over pattern, edges and surface rules
      colours[i] = pc.ramp[Math.min(pc.ramp.length - 1, r.stop)];
      tones[i] = Math.min(pc.ramp.length - 1, r.stop);
      continue;
    }
    let off = patternOffset(style.pattern, x, y, seedOf(r.type.id), phase);
    const joined = (n: ResolvedRef | null) =>
      !!n && (n.type === r.type || !!r.type.placement?.connects?.includes(n.type.id) || !!n.type.placement?.connects?.includes(r.type.id));
    const body = (dx: number, dy: number) => joined(at(x + dx, y + dy));
    const overlay = !!r.type.placement?.overlay;
    if (style.pattern?.kind === 'hem' && !overlay) {
      const hw = style.pattern.w;
      for (let d = 1; d <= hw && off === 0; d++)
        if (N4.some(([dx, dy]) => !body(dx * d, dy * d))) off = style.pattern.offset;
    }
    const outlined = !overlay && N4.some(([dx, dy]) => !body(dx, dy));
    let edged = false;
    if (style.edges?.lip && !overlay && (!body(0, -1) || !body(-1, 0))) {
      // the outline facing the light, one shade lighter; the far side keeps its colour
      off = 1;
      edged = true;
    }
    if (!edged) {
      // a seam where a different, connected type lies toward the light
      for (const [dx, dy] of [[0, -1], [-1, 0]]) {
        const nb = at(x + dx, y + dy);
        if (nb && nb.type !== r.type && joined(nb)) {
          const seam = style.joins?.[nb.type.id]?.seam ?? 'soft';
          if (seam !== 'none') off = seam === 'soft' ? -1 : -2;
          break;
        }
      }
    }
    if (torn.has(i)) off = 2;
    const seed = seedOf(r.type.id);
    if (style.liquid) {
      const lq = style.liquid;
      let d = 0;
      while (at(x, y - d - 1)?.type === r.type) d++;
      const lateral = [at(x - 1, y), at(x + 1, y)].some(n => !!n && n.type !== r.type);
      off = d === 0 ? lq.waterline : -Math.min(lq.depth.max, Math.floor(d / lq.depth.every));
      // below the waterline, the open outline takes the deepest band: a small puddle keeps its rim
      if (d > 0 && N4.some(([dx, dy]) => !at(x + dx, y + dy))) off = -lq.depth.max;
      if (d < 2 && lq.glint && hash(x, y, seed) / 4294967296 < lq.glint.density && (hash(x, y, seed + 1) + phase) % 2 === 0) off = 2;
      if (d < 2 && lateral && !materialOnly) off = lq.foam;
    } else if (style.glare && !edged) {
      const b = boxes.get(r.type.id)!;
      const span = Math.min(b.x1 - b.x0, b.y1 - b.y0) + 1;
      const s = x - b.x0 + (y - b.y0);
      const first = Math.max(1, Math.floor(span / 3));
      for (let k = 0; k < style.glare.streaks; k++) {
        const at0 = first + k * (style.glare.width + 2);
        if (s >= at0 && s < at0 + style.glare.width) {
          off = style.glare.offset;
          opaque[i] = true;
        }
      }
    }
    if (outlined && r.type.props.opacity === 'glass') opaque[i] = true;
    colours[i] = tone(pc, off);
    tones[i] = Math.max(0, Math.min(pc.ramp.length - 1, 2 + off));
  }
  return Object.assign(g, { colours, tones, opaque });
}

/** Resolves art for a variant and an optional target size into a local raster. */
export function resolveArt(art: Art, pack: StylePack, v: Variant = {}, size?: { w: number; h: number }, materialOnly = false): Raster {
  const { sheets, offset } = selectSheets(art, v);
  const fitted = size ? sheets.map(s => fitSheet(s, size.w, size.h)) : sheets;
  const w = size?.w ?? Math.max(0, ...fitted.map(s => s.w));
  const h = size?.h ?? Math.max(0, ...fitted.map(s => s.h));
  const cells: (RasterCell | null)[] = new Array(w * h).fill(null);
  const unknown = new Set<string>();
  for (const [sheetIndex, sheet] of fitted.entries()) {
    const g = resolveSheet(sheet, pack, v.phase ?? 0, unknown, materialOnly);
    for (let y = 0; y < Math.min(h, sheet.h); y++)
      for (let x = 0; x < Math.min(w, sheet.w); x++) {
        const r = g[y * sheet.w + x];
        const colour = g.colours[y * sheet.w + x];
        if (!r || !colour) continue;
        const i = y * w + x;
        const below = cells[i];
        const p = activeProps(r.type.props);
        const cell: RasterCell = {
          sheet: sheetIndex,
          ref: r.ref,
          colour,
          tone: g.tones[y * sheet.w + x],
          height: (below?.height ?? 0) + p.thickness,
          opacity: p.opacity,
          light: p.light,
          surface: p.surface,
          reflect: p.reflect,
        };
        if (g.opaque[y * sheet.w + x]) cell.opaque = true;
        if (p.opacity !== 'solid' && below) {
          const solid = below.opacity === 'solid' ? below : below.beneath;
          if (solid) cell.beneath = { ref: solid.ref, colour: solid.colour, height: solid.height };
        }
        cells[i] = cell;
      }
  }
  const support: number[] = [];
  if (art.support) {
    for (const run of art.support)
      for (let x = run.x; x < run.x + run.w; x++) if (x >= 0 && x < w && run.y >= 0 && run.y < h) support.push(run.y * w + x);
  } else {
    for (let x = 0; x < w; x++)
      for (let y = h - 1; y >= 0; y--)
        if (cells[y * w + x]) {
          support.push(y * w + x);
          break;
        }
  }
  return { w, h, cells, offset, unknown: [...unknown], support };
}
