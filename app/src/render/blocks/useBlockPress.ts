import { AlphaType, ColorType, type CanvasRef } from '@shopify/react-native-skia';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { GestureResponderEvent } from 'react-native';
import { minHitBlocks } from '../../blocks/grid';
import {
  covers,
  hitAt,
  localBlock,
  revealAt,
  revealLook,
  type HitPiece,
  type TextBox,
} from '../../blocks/hit';
import type { StylePack } from '../../blocks/types';
import type { BlockCanvasProps } from './BlockCanvas';

const LONG_PRESS_MS = 500;
const REVEAL_HOLD_MS = 2000;
const SLOP_PT = 8;

/** Native responder semantics (including cancellation by a scroll parent) for presses. */
export function useBlockPress(
  B: number,
  r: number,
  w: number,
  h: number,
  boxes: TextBox[],
  pack: StylePack,
  canvasRef: RefObject<CanvasRef | null>,
  lighting: boolean,
  reduced: boolean,
  currentHits: () => HitPiece[],
  onTap: BlockCanvasProps['onTap'],
  dragId?: string,
) {
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [sampled, setSampled] = useState<Record<string, ReturnType<typeof revealLook>>>({});
  const holdingLamp = useRef(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const press = useRef<{
    x: number;
    y: number;
    lamp: boolean;
    timer: ReturnType<typeof setTimeout>;
    long: boolean;
  } | null>(null);
  const blockAt = (e: GestureResponderEvent) => ({
    x: Math.floor(e.nativeEvent.locationX / B),
    y: Math.floor(e.nativeEvent.locationY / B),
  });
  const cancel = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  const onGrant = (e: GestureResponderEvent) => {
    cancel();
    const b = blockAt(e);
    const lamp =
      !!dragId &&
      currentHits()
        .reverse()
        .find((p) => covers(p, b.x, b.y))?.id === dragId;
    holdingLamp.current = lamp;
    const timer = setTimeout(() => {
      if (!press.current) return;
      press.current.long = true;
      const show = revealAt(boxes, currentHits(), b.x, b.y);
      if (show.length) {
        if (hideTimer.current) clearTimeout(hideTimer.current);
        setRevealed(new Set(show.map((s) => `${s.node}|${s.x}|${s.y}`)));
        if (lighting) {
          setSampled({});
          void canvasRef.current
            ?.makeImageSnapshotAsync()
            .then((img) => {
              if (!img) return;
              try {
                const iw = img.width(),
                  ih = img.height();
                const bytes = img.readPixels(0, 0, {
                  width: iw,
                  height: ih,
                  colorType: ColorType.RGBA_8888,
                  alphaType: AlphaType.Unpremul,
                });
                if (!bytes) return;
                const looks: Record<string, ReturnType<typeof revealLook>> = {};
                for (const box of show) {
                  const colours = new Set<string>();
                  for (
                    let y = Math.max(0, Math.floor((box.y * ih) / h));
                    y < Math.min(ih, Math.ceil(((box.y + box.h) * ih) / h));
                    y++
                  )
                    for (
                      let x = Math.max(0, Math.floor((box.x * iw) / w));
                      x < Math.min(iw, Math.ceil(((box.x + box.w) * iw) / w));
                      x++
                    ) {
                      const i = (y * iw + x) * 4;
                      if (bytes[i + 3])
                        colours.add(
                          '#' +
                            ((bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2])
                              .toString(16)
                              .padStart(6, '0'),
                        );
                    }
                  looks[box.node + '|' + box.x + '|' + box.y] = revealLook(pack, [...colours]);
                }
                setSampled(looks);
              } finally {
                img.dispose();
              }
            })
            .catch(() => {
              /* The contrast-safe plate is already visible. */
            });
        }
      }
    }, LONG_PRESS_MS);

    press.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, lamp, timer, long: false };
  };
  const onMove = (e: GestureResponderEvent) => {
    const p = press.current;
    if (!p) return;
    const dx = e.nativeEvent.pageX - p.x,
      dy = e.nativeEvent.pageY - p.y;
    if (
      p.lamp
        ? Math.round(dx / B) !== 0 || Math.round(dy / B) !== 0
        : !p.long && Math.hypot(dx, dy) > SLOP_PT
    )
      cancel();
  };
  const onRelease = (e: GestureResponderEvent) => {
    if (holdingLamp.current) onMove(e);
    holdingLamp.current = false;
    const p = press.current;
    press.current = null;
    if (!p) return;
    clearTimeout(p.timer);
    if (p.long) {
      // the reveal holds for 2 s after release, or ends at once under reduced motion
      hideTimer.current = setTimeout(() => setRevealed(new Set()), reduced ? 0 : REVEAL_HOLD_MS);
      return; // a long press never fires a tap
    }
    const b = blockAt(e);
    const hitPieces = currentHits();
    const slop: Record<string, number> = {};
    for (const p of hitPieces)
      if (p.kind === 'control' || p.kind === 'me')
        slop[p.id] = Math.max(0, Math.ceil((minHitBlocks(r) - Math.min(p.raster.w, p.raster.h)) / 2));
    const hit = hitAt(hitPieces, b.x, b.y, slop);
    if (hit) onTap?.(hit.id, localBlock(hit, b.x, b.y));
  };

  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (press.current) clearTimeout(press.current.timer);
    },
    [],
  );
  return {
    revealed,
    sampled,
    responder: {
      onStartShouldSetResponder: () => true,
      onResponderGrant: onGrant,
      onResponderMove: onMove,
      onResponderRelease: onRelease,
      onResponderTerminationRequest: () => !holdingLamp.current,
      onResponderTerminate: () => {
        holdingLamp.current = false;
        cancel();
        setRevealed(new Set());
      },
    },
  };
}
