import type { TextStyle } from 'react-native';
import type { StylePack } from '../../blocks/types';
import { type as typography } from '../../design/tokens';
import type { PropValue, RenderNode } from '../../protocol';
import type { SegmentFormatter } from '../segments';
import type { TextFrame } from './BlockCanvas';

export type Label = Omit<TextFrame, 'x' | 'y' | 'w' | 'h'>;

/** A measured label in whole blocks; the screen and the trial render share it (design_her_view §6.1). */
export function labelBlocks(width: number, height: number, B: number) {
  return { w: Math.ceil(width / B - 1e-6), h: Math.ceil(height / B - 1e-6) };
}

export function formatProp(value: PropValue | undefined, format: SegmentFormatter) {
  return typeof value === 'string' || Array.isArray(value) ? format(value) : '';
}

export function packFont(pack: StylePack, script: string, font: 'short' | 'long') {
  const name = (pack.fonts.byScript?.[script] ?? pack.fonts)[font];
  return name === 'Nunito' ? 'Nunito_700Bold' : name === 'Fredoka' ? 'Fredoka_600SemiBold' : name;
}

export function pageLabel(
  n: RenderNode,
  pack: StylePack,
  format: SegmentFormatter,
  script: string,
  rtl: boolean,
  zoom: number,
): Label | undefined {
  const p = n.props;
  if (n.type === 'image') {
    const uri = formatProp(p.src, format);
    return uri
      ? { node: n.id, text: '', colour: pack.page.text, photo: { uri, label: formatProp(p.label, format) } }
      : undefined;
  }
  if (!['text-frame', 'button', 'input', 'checkbox', 'switch', 'portal'].includes(n.type)) return;
  const text =
    n.type === 'input'
      ? formatProp(p.value, format) || formatProp(p.placeholder, format)
      : n.text
        ? format(n.text)
        : formatProp(p.label, format);
  if (!text && n.type !== 'input') return;
  const font = p.font === 'long' || (!p.font && n.type === 'text-frame') ? 'long' : 'short';
  const family = packFont(pack, script, font);
  const role = p.size === 'caption' || p.size === 'title' || p.size === 'display' ? p.size : 'body';
  const align = p.align ?? (n.type === 'button' || n.type === 'portal' ? 'center' : 'start');
  return {
    node: n.id,
    text,
    font,
    family,
    size: typography[role].size * zoom,
    colour: typeof p.colour === 'string' ? p.colour : pack.page.text,
    weight: p.weight as TextStyle['fontWeight'],
    align: align === 'center' ? 'center' : (align === 'end') !== rtl ? 'right' : 'left',
    lit: p.lit === undefined ? undefined : Number(p.lit),
    maxLines: Number(p['max-lines'] ?? p.maxLines) || undefined,
    outline: pack.text[String(p.outline)],
    glow: pack.text[String(p.glow)],
  };
}
