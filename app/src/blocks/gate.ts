/**
 * The pack gate (docs/ui/design_block_world.md §4.3, §6 inv. 7). A pack
 * ships only if it styles every catalog block and every text pairing passes
 * contrast on the block's interior colours: base, pattern colours and its
 * contact shade, at both text sizes.
 */
import { BLOCK_TYPES, resolveRef } from './catalog.ts';
import { MIN_CONTRAST, contrast, format, parse, tone } from './colour.ts';
import { patternOffsets, QUIET, quietShare, seedOf } from './pattern.ts';
import { chrome as tokens, resolveTheme, themes } from '../design/tokens.ts';
import { resolveArt } from './stageA.ts';
import { blockPx, DENSITIES, halfPx } from './grid.ts';
import { BACK_FACE_PT, packChrome } from './packChrome.ts';
import { CHROME_ICONS } from './types.ts';
import type { Art, BlockRef, BlockType, RGB, State, StylePack } from './types.ts';


/** The colours text can sit on inside a cluster of this block. */
export function textBackgrounds(pack: StylePack, ref: BlockRef): RGB[] {
  const r = resolveRef(ref);
  if (!r) return [];
  const m = pack.materials[r.type.id];
  const c = m?.colours[r.colour];
  if (!c) return [];
  const set = new Set<RGB>([c.base, tone(c, -pack.contact)]);
  for (const o of patternOffsets(m.pattern)) set.add(tone(c, o));
  return [...set];
}

/** The text colours allowed directly on a block (its own entry, else its type's). */
export function allowedText(pack: StylePack, ref: BlockRef): string[] {
  const r = resolveRef(ref);
  if (!r) return [];
  return pack.textOn[r.ref] ?? pack.textOn[r.type.id] ?? [];
}

export function passes(pack: StylePack, text: string, ref: BlockRef): boolean {
  const fg = pack.text[text];
  if (!fg) return false;
  const bgs = textBackgrounds(pack, ref);
  return bgs.length > 0 && bgs.every(bg => contrast(fg, bg) >= Math.max(MIN_CONTRAST.small, MIN_CONTRAST.large));
}

function compositedEnds(colour: RGB, opacity: number): RGB[] {
  const [r, g, b] = parse(colour);
  return [0, 255].map(value => {
    const backdrop = value * (1 - opacity);
    return format([r * opacity + backdrop, g * opacity + backdrop, b * opacity + backdrop]);
  });
}

/** Official glyphs are centred on their button faces. Sample each occupied glyph cell. */
function iconBackground(pack: StylePack, face: Art, icon: Art, backScale?: number) {
  const faceUnit = backScale === undefined ? 1 : blockPx(backScale);
  const iconUnit = backScale === undefined ? 1 : halfPx(backScale);
  const side = backScale === undefined ? undefined : Math.floor(BACK_FACE_PT * backScale / faceUnit);
  const background = resolveArt(face, pack, {}, side === undefined ? undefined : { w: side, h: side });
  const glyph = resolveArt(icon, pack);
  if (background.unknown.length || glyph.unknown.length) return [];
  const offsetX = (background.w * faceUnit - glyph.w * iconUnit) / 2;
  const offsetY = (background.h * faceUnit - glyph.h * iconUnit) / 2;
  const colours = new Set<RGB>();
  for (let y = 0; y < glyph.h; y++) {
    for (let x = 0; x < glyph.w; x++) {
      const row = y * glyph.w;
      // The back arrow is mirrored in RTL. Check the backing under both directions.
      if (!glyph.cells[row + x] && !(backScale !== undefined && glyph.cells[row + glyph.w - 1 - x])) continue;
      const left = Math.floor((offsetX + x * iconUnit) / faceUnit);
      const right = Math.ceil((offsetX + (x + 1) * iconUnit) / faceUnit);
      const top = Math.floor((offsetY + y * iconUnit) / faceUnit);
      const bottom = Math.ceil((offsetY + (y + 1) * iconUnit) / faceUnit);
      if (left < 0 || right > background.w || top < 0 || bottom > background.h) return [];
      for (let row = top; row < bottom; row++) {
        for (let col = left; col < right; col++) {
          const cell = background.cells[row * background.w + col];
          if (!cell || cell.opacity !== 'solid') return [];
          colours.add(cell.colour);
        }
      }
    }
  }
  return [...colours];
}

function refsOfKey(key: string): BlockRef[] {
  if (key.includes(':')) return resolveRef(key) ? [key] : [];
  const t = BLOCK_TYPES.find(b => b.id === key);
  return t ? t.colours.map(c => `${t.id}:${c}`) : [];
}

export interface GateProblem {
  kind: 'missing-material' | 'missing-colour' | 'bad-ramp' | 'unknown-key' | 'unknown-text' | 'contrast' | 'noisy' | 'bad-skin' | 'bad-page' | 'bad-chrome';
  detail: string;
}

export function checkPack(pack: StylePack, types: readonly BlockType[] = BLOCK_TYPES): GateProblem[] {
  const out: GateProblem[] = [];
  const chrome = packChrome(pack);
  if (!chrome) out.push({ kind: 'bad-chrome', detail: 'missing colours, skins or icons' });
  else {
    const check = (fg: RGB, backgrounds: RGB[], detail: string) => {
      if (!backgrounds.length || backgrounds.some(bg => contrast(fg, bg) < MIN_CONTRAST.large))
        out.push({ kind: 'contrast', detail });
    };
    check(chrome.ink, [chrome.outline], 'chrome ink on outline');
    for (const [name, fg] of [['bar', chrome.inkMuted], ['tab', chrome.inkActive]] as const) {
      const art = chrome[name];
      if (art.grain !== 'block' || art.base.some(s => s.stretch?.kind !== 'nine'))
        out.push({ kind: 'bad-chrome', detail: name + ' skin' });
      const sizes = name === 'bar' ? [{ w: 96, h: 21 }, { w: 160, h: 24 }] : [{ w: 16, h: 16 }, { w: 18, h: 18 }];
      const colours = new Set<RGB>();
      for (const size of sizes) {
        const raster = resolveArt(art, pack, {}, size);
        if (raster.unknown.length || (name === 'bar' && raster.cells.some(cell => !cell || cell.opacity !== 'solid'))) {
          out.push({ kind: 'bad-chrome', detail: name + ' colour or opacity' });
          continue;
        }
        for (const cell of raster.cells) if (cell) colours.add(cell.colour);
      }
      check(fg, [...colours], 'chrome icon on ' + name);

    }
    for (const name of CHROME_ICONS) {
      const art = chrome.icons[name]!;
      if (art.grain !== 'half' || art.base.some(s => s.w !== 16 || s.h !== 16 ||
          Object.values(s.legend).some(ref => resolveRef(ref)?.type.id !== 'paint')))
        out.push({ kind: 'bad-chrome', detail: name + ' icon' });
    }
    if (chrome.ring.grain !== 'half') out.push({ kind: 'bad-chrome', detail: 'ring skin' });
    check(chrome.ink, iconBackground(pack, chrome.ring, chrome.icons.avatar!), 'chrome avatar on pixel ring');
    const back = DENSITIES.map(scale => iconBackground(pack, chrome.tab, chrome.icons.back!, scale));
    check(chrome.ink, back.every(colours => colours.length) ? back.flat() : [], 'chrome back icon on pixel button');
    for (const theme of Object.values(themes)) {
      const colours = resolveTheme(theme).semantic;
      check(chrome.inkActive, [colours['surface-raised']], 'chrome active icon on raised circle');
      const button = tokens.button;
      check(chrome.ink, compositedEnds(colours[button.color], button.opacity), 'chrome icons on smooth buttons');
      for (const tint of [tokens.dock, tokens.dockSolid])
        check(chrome.inkMuted, compositedEnds(colours[tint.color], tint.opacity), 'chrome muted icon on smooth dock');
    }
  }
  const pageText = pack.page?.text;
  if (!pageText || !pack.page.backdrop || !allowedText(pack, pack.page.backdrop).includes(pageText))
    out.push({ kind: 'bad-page', detail: 'page backdrop and text' });
  for (const kind of ['button', 'checkbox', 'switch', 'input', 'portal'] as const) {
    const art = pack.skins?.[kind];
    const states: State[] = ['pressed', 'disabled', 'focus'];
    if (kind === 'checkbox' || kind === 'switch') states.push('checked');
    if (!art?.base.length || art.base.some(s => s.stretch?.kind !== 'nine') || states.some(s => !art.states?.[s])) {
      out.push({ kind: 'bad-skin', detail: kind });
      continue;
    }
    // Only the repeatable centre sits under the label.
    for (const s of [...art.base, ...Object.values(art.states ?? {}).flatMap(v => v.sheets ?? [])]) {
      const b = s.stretch;
      if (b?.kind !== 'nine') continue;
      const centre = s.rows.slice(b.top, s.h - b.bottom).map(row => row.slice(b.left, s.w - b.right)).join('');
      for (const key of new Set(centre)) {
        if (key !== '.' && (!s.legend[key] || !allowedText(pack, s.legend[key]).includes(pageText)))
          out.push({ kind: 'bad-skin', detail: kind + ' text on ' + s.legend[key] });
      }
    }
  }
  for (const t of types) {
    const m = pack.materials[t.id];
    if (!m) {
      out.push({ kind: 'missing-material', detail: t.id });
      continue;
    }
    // quiet faces: most of a face is one colour (§4.3)
    const share = quietShare(m.pattern, seedOf(t.id));
    if (share < QUIET.share) out.push({ kind: 'noisy', detail: `${t.id} ${Math.round(share * 100)}%` });
    for (const c of t.colours) {
      const pc = m.colours[c];
      if (!pc) out.push({ kind: 'missing-colour', detail: `${t.id}:${c}` });
      else if (pc.ramp.length < 2 || pc.ramp.length > 5) out.push({ kind: 'bad-ramp', detail: `${t.id}:${c}` });
    }
  }
  for (const [key, texts] of Object.entries(pack.textOn)) {
    const refs = refsOfKey(key);
    if (!refs.length) {
      out.push({ kind: 'unknown-key', detail: key });
      continue;
    }
    for (const text of texts) {
      if (!pack.text[text]) {
        out.push({ kind: 'unknown-text', detail: `${key} ${text}` });
        continue;
      }
      for (const ref of refs) {
        // a type key covers only colours without their own entry
        if (!key.includes(':') && pack.textOn[ref]) continue;
        if (!passes(pack, text, ref)) out.push({ kind: 'contrast', detail: `${text} on ${ref}` });
      }
    }
  }
  return out;
}

/** Every pairing that passes the gate, folded into type defaults and per-colour exceptions. */
export function derivePairings(pack: StylePack, types: readonly BlockType[] = BLOCK_TYPES): Record<string, string[]> {
  const texts = Object.keys(pack.text);
  const out: Record<string, string[]> = {};
  for (const t of types) {
    const per = t.colours.map(c => texts.filter(x => passes(pack, x, `${t.id}:${c}`)));
    const common = texts.filter(x => per.every(p => p.includes(x)));
    out[t.id] = common;
    t.colours.forEach((c, i) => {
      if (per[i].length !== common.length) out[`${t.id}:${c}`] = per[i];
    });
  }
  return out;
}
