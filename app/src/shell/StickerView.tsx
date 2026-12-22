/** A sticker of hers in the chat (navigation §4.7): block art, still or moving. */
import { useContext, useEffect, useMemo, useState } from 'react';
import { PixelRatio, Pressable } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import type { Sticker } from '../agent/stickers/book';
import { resolveArt } from '../blocks/stageA';
import { useReducedMotion } from '../design/motion';
import { useT } from '../i18n';
import { PageSettings } from '../render/blocks/pageSettings';
import { useShell } from './ShellProvider';

const SIDE = 136;
/** It moves for this long, then rests; a tap plays it again. */
const PLAY_MS = 8000;

/** `onHold`: a long press, for the message around it. `onPress` instead of playing it again. `own`: the user sent it. */
export function StickerView({ sticker, onHold, onPress, label, own, side = SIDE }: { sticker: Sticker; onHold?: () => void; onPress?: () => void; label?: string; own?: boolean; side?: number }) {
  const t = useT();
  const { herName } = useShell();
  const { pack } = useContext(PageSettings);
  const still = useReducedMotion();
  const { art } = sticker;
  const count = art.frames?.sheets.length ?? 1;
  const [frame, setFrame] = useState(0);
  const [plays, setPlays] = useState(0);
  /** One path per colour and frame, so a step redraws a handful of shapes. */
  const frames = useMemo(() => Array.from({ length: count }, (_, i) => {
    const raster = resolveArt(art, pack, { frame: i });
    const paths = new Map<string, string>();
    for (let y = 0; y < raster.h; y++) {
      for (let x = 0; x < raster.w;) {
        const colour = raster.cells[y * raster.w + x]?.colour;
        let end = x + 1;
        while (end < raster.w && raster.cells[y * raster.w + end]?.colour === colour) end++;
        if (colour) paths.set(colour, `${paths.get(colour) ?? ''}M${x} ${y}h${end - x}v1H${x}z`);
        x = end;
      }
    }
    return { w: raster.w, h: raster.h, paths: [...paths] };
  }), [art, count, pack]);
  useEffect(() => {
    if (count < 2 || still) return;
    const step = 1000 / art.frames!.fps;
    let shown = 0;
    const timer = setInterval(() => {
      shown++;
      const over = shown * step >= PLAY_MS && shown % count === 0;
      setFrame(shown % count);
      if (over) clearInterval(timer);
    }, step);
    return () => clearInterval(timer);
  }, [art, count, still, plays]);
  const { w, h, paths } = frames[still ? 0 : frame];
  // Whole pixels, so no seams show between blocks.
  const unit = PixelRatio.roundToNearestPixel(Math.floor((side * PixelRatio.get()) / Math.max(w, h)) / PixelRatio.get());
  return (
    <Pressable role={onPress ? 'button' : 'img'} aria-label={label ?? t(own ? 'shell.sticker_own' : 'shell.sticker', { name: herName, sticker: sticker.name })} onPress={onPress ?? (() => setPlays((n) => n + 1))} onLongPress={onHold} style={{ alignSelf: own ? 'flex-end' : onPress ? 'center' : 'flex-start' }}>
      <Svg width={w * unit} height={h * unit} viewBox={`0 0 ${w} ${h}`}>
        {paths.map(([colour, d]) => <Path key={colour} d={d} fill={colour} />)}
      </Svg>
    </Pressable>
  );
}
