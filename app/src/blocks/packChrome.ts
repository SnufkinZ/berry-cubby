import { CHROME_ICONS, type StylePack } from './types.ts';

export const BACK_FACE_PT = 40;

/** A partial pack uses the platform's smooth materials and glyphs. */
export function packChrome(pack: StylePack) {
  const { chrome, icons } = pack;
  if (!chrome || !icons) return;
  const { navBar, bar, tab, ring, ink, inkMuted, inkActive, outline } = chrome;
  if (!bar?.base.length || !tab?.base.length || !ring?.base.length || !ink || !inkMuted || !inkActive || !outline ||
      !pack.text[ink] || !pack.text[inkMuted] || !pack.text[inkActive] || !pack.text[outline] ||
      CHROME_ICONS.some(name => !icons[name]?.base.length)) return;
  return {
    navBar, bar, tab, ring, icons,
    ink: pack.text[ink], inkMuted: pack.text[inkMuted], inkActive: pack.text[inkActive], outline: pack.text[outline],
  };
}
