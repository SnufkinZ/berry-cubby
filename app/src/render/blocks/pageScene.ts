import { art1, tile } from '../../blocks/build';
import type { Art, State, StylePack } from '../../blocks/types';
import type { RenderNode } from '../../protocol';
import { follows } from './follow';
import type { SceneMotion } from './motion';
import type { CanvasPiece, TextFrame } from './BlockCanvas';
import { isBlockControl, skinFor, type PageBox } from './pageLayout';

const empty: Art = { grain: 'block', base: [] };
const backdrops = new WeakMap<StylePack, Art>();
export function sceneFor(
  boxes: PageBox[],
  nodes: ReadonlyMap<string, RenderNode>,
  pack: StylePack,
  getArt: (hash: string) => Art | undefined,
  frame: (node: RenderNode) => Omit<TextFrame, 'x' | 'y' | 'w' | 'h'> | undefined,
  pressed?: string,
  focused?: string,
  height = Math.max(1, boxes[0].h),
  width = boxes[0].w,
  readOnly = false,
  links?: ReadonlyMap<string, string>,
) {
  let backdrop = backdrops.get(pack);
  if (!backdrop) {
    backdrop = art1(tile(1, 1, pack.page.backdrop));
    backdrops.set(pack, backdrop);
  }
  const pieces: CanvasPiece[] = [
    {
      id: '/backdrop',
      pageBackdrop: true,
      art: backdrop,
      hash: pack.page.backdrop,
      x: 0,
      y: 0,
      depth: 'far',
      size: { w: width, h: height },
    },
  ];
  const texts: TextFrame[] = [];
  const pressNode = pressed ? nodes.get(pressed) : undefined;
  const pressedOffset = pressNode && !pressNode.props.disabled
    ? skinFor(pressNode, pack, getArt)?.states?.pressed?.offset : undefined;
  const localParents = new Map<string, string>();
  if (!links) {
    for (const box of boxes) for (const child of nodes.get(box.id)?.children ?? []) localParents.set(child, box.id);
  }
  const motion: SceneMotion = {
    links: links ?? localParents,
    boxes: boxes.map(b => ({ id: b.id, art: '', x: b.x, y: b.y, w: b.w, h: b.h, layoutY: b.layoutY })),
  };
  const pressedBoxes = new Map<string, PageBox>();
  const effectOrigins: NonNullable<SceneMotion['effectOrigins']> = {};
  for (const box of boxes) {
    const n = nodes.get(box.id)!;
    const art = skinFor(n, pack, getArt);
    const inheritsPress = !!pressed && pressedOffset && follows(n.id, pressed, motion.links);
    const shift = inheritsPress || n.id === pressed ? pressedOffset : undefined;
    const content = shift ? { ...box.content, x: box.content.x + shift.x, y: box.content.y + shift.y } : box.content;
    if (n.type === 'effect') effectOrigins[n.id] = { x: box.x + (shift?.x ?? 0), y: box.y + (shift?.y ?? 0) };
    if (shift) pressedBoxes.set(box.id, { ...box, x: box.x + shift.x, y: box.y + shift.y, content });
    const states = new Set<State>();
    if (pressed === n.id && !n.props.disabled) states.add('pressed');
    if (focused === n.id) states.add('focus');
    if (n.props.disabled) states.add('disabled');
    if (n.props.checked || n.props.on) states.add('checked');
    if (n.props.selected) states.add('selected');
    const kind =
      n.type === 'me' || n.type === 'tap-area' ? n.type : isBlockControl(n.type) ? 'control' : 'art';
    // Text needs its own tree-order marker even when it has no painted blocks.
    const t = frame(n);
    if (art || kind !== 'art' || t || (n.skin && n.art)) {
      const piece: CanvasPiece = {
        id: n.id,
        skinnedFrame: n.type === 'text-frame' && !!n.skin,
        x: box.x + (inheritsPress ? pressedOffset.x : 0),
        y: box.y + (inheritsPress ? pressedOffset.y : 0),
        layoutX: box.x,
        layoutY: box.layoutY ?? box.y,
        // The page's own skin reaches the bottom of the screen, not only the end of its content.
        size: { w: box.w, h: box === boxes[0] && n.type === 'page' && n.skin ? Math.max(box.h, height - box.y) : box.h },
        kind,
        art: art ?? empty,
        hash:
          n.type === 'me'
            ? '/platform/character'
            : (n.skin ?? n.art ?? (art ? pack.id + '/' + n.type : '/empty')),
        depth: n.depth,
        ...(n.light && { light: n.light }),
        variant: { states, value: n.artValue },
        clip: box.clip,
      };
      pieces.push(piece);
      if (n.type !== 'me' && n.skin && n.art) {
        const overlay = getArt(n.art);
        if (overlay) pieces.push({
          ...piece, id: '/art/' + n.id, node: n.id, art: overlay, hash: n.art,
          x: piece.x + (states.has('pressed') ? (pressedOffset?.x ?? 0) - (overlay.states?.pressed?.offset?.x ?? 0) : 0),
          y: piece.y + (states.has('pressed') ? (pressedOffset?.y ?? 0) - (overlay.states?.pressed?.offset?.y ?? 0) : 0),
        });
      }
    }
    if (t) {
      const frame = { ...t, ...content, clip: box.clip };
      if (readOnly || n.type !== 'input') texts.push(frame);
    }
  }
  return { pieces, texts, motion: { ...motion, effectOrigins }, pressedBoxes };
}
