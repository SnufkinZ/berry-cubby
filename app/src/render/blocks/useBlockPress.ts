import { AlphaType, ColorType, type CanvasRef } from '@shopify/react-native-skia';
import { useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { Platform, type GestureResponderEvent } from 'react-native';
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
import type { BlockCanvasProps, ScrollRegionGesture } from './BlockCanvas';
import { pressTarget } from './arrange';
import { speed } from '../speed';
import type { ArrangeGesture } from './useArrange';
import { PageScrollEnabled } from '../layout/RoomFrame';

const LONG_PRESS_MS = 500;
const REVEAL_HOLD_MS = 2000;
const SLOP_PT = 8;

function atScrollEdge(offset: number, max: number, direction: number) {
  return (direction < 0 && offset <= 0) || (direction > 0 && offset >= max);
}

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
  onPressState?: BlockCanvasProps['onPressState'],
  scrollGesture?: BlockCanvasProps['scrollGesture'],
  surfaceY = 0,
  surfaceH = h,
  arrange?: ArrangeGesture,
) {
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [sampled, setSampled] = useState<Record<string, ReturnType<typeof revealLook>>>({});
  const lifting = useRef(false);
  const holdingLamp = useRef(false);
  const pageScroll = useContext(PageScrollEnabled);
  const nativeScroll = Platform.OS === 'android' ? pageScroll : undefined;
  const scroll = useRef<{
    region: ScrollRegionGesture;
    startY: number;
    lastY: number;
    offset: number;
    direction: number;
    holdingPage: boolean;
  } | undefined>(undefined);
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
    speed.pressOver(true);
    onPressState?.();
  };
  const onGrant = (e: GestureResponderEvent) => {
    cancel();
    const b = blockAt(e);
    const region = arrange ? undefined : scrollGesture?.(b.x, b.y);
    const y = e.nativeEvent.pageY;
    scroll.current = region && { region, startY: y, lastY: y, offset: region.initial, direction: 0, holdingPage: true };
    if (region) nativeScroll?.(false);
    if (onPressState) {
      const id = hitAt(currentHits(), b.x, b.y)?.id;
      if (id) speed.pressed(e.nativeEvent.timestamp);
      onPressState(id);
    }
    const lamp =
      !!dragId &&
      currentHits()
        .reverse()
        .find((p) => covers(p, b.x, b.y))?.id === dragId;
    holdingLamp.current = lamp;
    const timer = setTimeout(() => {
      if (!press.current) return;
      press.current.long = true;
      const hits = currentHits();
      const target = arrange && pressTarget(boxes, hits, b);
      if (arrange && target && target.piece?.kind !== 'me') {
        const text = target.text.at(-1);
        const grip = target.piece?.frameGrip && (!text || target.piece.id === text.node);
        lifting.current = arrange.lift(b, text?.node ?? target.piece?.id, !!text && !grip);
        if (lifting.current) {
          pageScroll?.(false);
          return;
        }
        if (grip) return;
      }
      const show = target ? target.text : revealAt(boxes, hits, b.x, b.y);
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
                const iw = img.width();
                const ih = img.height();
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
                    let y = Math.max(0, Math.floor(((box.y - surfaceY) * ih) / surfaceH));
                    y < Math.min(ih, Math.ceil(((box.y + box.h - surfaceY) * ih) / surfaceH));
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
    if (lifting.current) {
      arrange?.move(blockAt(e));
      return;
    }
    const drag = scroll.current;
    const y = e.nativeEvent.pageY;
    if (drag && (drag.direction !== 0 || Math.abs(drag.startY - y) > SLOP_PT)) {
      cancel();
      drag.direction = Math.sign(drag.lastY - y) || drag.direction;
      drag.offset = Math.min(drag.region.max, Math.max(0, drag.offset + (drag.lastY - y) / B));
      drag.lastY = y;
      drag.region.move(Math.round(drag.offset));
      const hold = !atScrollEdge(drag.offset, drag.region.max, drag.direction);
      if (drag.holdingPage !== hold) {
        drag.holdingPage = hold;
        nativeScroll?.(!hold);
      }
      return;
    }
    const p = press.current;
    if (!p) return;
    const dx = e.nativeEvent.pageX - p.x;
    const dy = e.nativeEvent.pageY - p.y;
    if (
      p.lamp
        ? Math.round(dx / B) !== 0 || Math.round(dy / B) !== 0
        : !p.long && Math.hypot(dx, dy) > SLOP_PT
    )
      cancel();
  };
  const onRelease = (e: GestureResponderEvent) => {
    if (lifting.current) {
      lifting.current = false;
      pageScroll?.(true);
      cancel();
      arrange?.release(blockAt(e));
      return;
    }
    speed.pressOver();
    speed.tapped(e.nativeEvent.timestamp);
    onPressState?.();
    if (scroll.current?.holdingPage) nativeScroll?.(true);
    scroll.current = undefined;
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
    if (hit && (!arrange || hit.kind === 'me')) onTap?.(hit.id, localBlock(hit, b.x, b.y));
  };

  const arranging = !!arrange;
  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (press.current) clearTimeout(press.current.timer);
      if (scroll.current?.holdingPage) nativeScroll?.(true);
      if (lifting.current) pageScroll?.(true);
      press.current = null;
      lifting.current = false;
      scroll.current = undefined;
    },
    [arranging, nativeScroll, pageScroll],
  );
  return {
    revealed,
    sampled,
    responder: {
      onStartShouldSetResponder: () => true,
      onResponderGrant: onGrant,
      onResponderMove: onMove,
      onResponderRelease: onRelease,
      onResponderTerminationRequest: (e: GestureResponderEvent) => {
        if (lifting.current || holdingLamp.current) return false;
        const drag = scroll.current;
        if (!drag) return true;
        const direction = Math.sign(drag.lastY - e.nativeEvent.pageY) || drag.direction;
        return atScrollEdge(drag.offset, drag.region.max, direction);
      },
      onResponderTerminate: () => {
        if (lifting.current) {
          lifting.current = false;
          pageScroll?.(true);
          arrange?.cancel();
        }
        holdingLamp.current = false;
        if (scroll.current?.holdingPage) nativeScroll?.(true);
        scroll.current = undefined;
        cancel();
        setRevealed(new Set());
      },
    },
  };
}
