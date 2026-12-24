/**
 * The text of a place (docs/ui/design_world_engine.md §4.2, block world §4.8): its ink in the light it
 * stands in, what of it lies behind something, and how it is read when a long press asks for it.
 */
import { frameInks } from '../blocks/centreLight';
import { coverCells, revealAt, revealLook, type HitPiece, type RevealLook, type TextBox } from '../blocks/hit';
import type { ShaderScene, skyAt } from '../blocks/shaderBuffers';
import type { ShaderPack, StylePack } from '../blocks/types';
import type { TextFrame } from '../render/blocks/BlockCanvas';
import { frameClips } from '../render/blocks/FrameClip';
import type { Rect } from './painter';

export interface Look { ink: string; /** The outline she gave it, in the light. */ edge: string | null; /** The parts that nothing covers, from its own corner; null when that is all of it. */ shows: Rect[] | null }

export function lookOf(t: TextFrame, order: number, hits: readonly HitPiece[], w: number, h: number,
  { pack, shader, scene, sky }: { pack: StylePack; shader: ShaderPack; scene?: ShaderScene; sky: ReturnType<typeof skyAt> }): Look {
  const colour = pack.text[t.colour] ?? pack.text[pack.page.text];
  const inks = frameInks(colour, t.outline, t.lit, t.x + t.w / 2, t.y + t.h / 2, scene ? [scene] : [], shader, sky);
  const covered = coverCells(boxOf(t, order, colour), hits, w, h);
  return { ink: inks.fill[0], edge: inks.outline[0] ?? null, shows: covered.length ? frameClips(t, [covered], w)[0].rects : null };
}
const boxOf = (t: TextFrame, order: number, colour: string): TextBox => ({ node: t.node, x: t.x, y: t.y, w: t.w, h: t.h, clip: t.clip, photo: !!t.photo, order, colour });

/** What a long press at this block brings out. */
export const revealed = (texts: readonly TextFrame[], hits: readonly HitPiece[], x: number, y: number): string[] =>
  revealAt(texts.map((t) => boxOf(t, 0, '')), hits, x, y).map((t) => t.node);

/** The look in which a text is read over anything: from the colours of the picture behind it. */
export function readable(pack: StylePack, t: TextFrame, cells: Uint8Array | null, w: number, h: number): RevealLook {
  const seen = new Set<string>();
  if (cells) for (let y = Math.max(0, t.y); y < Math.min(h, t.y + t.h); y++)
    for (let x = Math.max(0, t.x); x < Math.min(w, t.x + t.w); x++) {
      const i = 4 * (y * w + x);
      seen.add('#' + ((cells[i] << 16) | (cells[i + 1] << 8) | cells[i + 2]).toString(16).padStart(6, '0'));
    }
  return revealLook(pack, seen.size ? [...seen] : ['#000000', '#FFFFFF']);
}
