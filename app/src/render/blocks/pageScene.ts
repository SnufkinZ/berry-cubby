import { art1, tile } from '../../blocks/build';
import type { Art, State, StylePack } from '../../blocks/types';
import type { RenderNode } from '../../protocol';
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
  for (const box of boxes) {
    const n = nodes.get(box.id)!;
    const art = skinFor(n, pack, getArt);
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
        x: box.x,
        y: box.y,
        layoutY: box.layoutY,
        size: { w: box.w, h: box.h },
        kind,
        art: art ?? empty,
        hash:
          n.type === 'me'
            ? '/platform/character'
            : (n.skin ?? n.art ?? (art ? pack.id + '/' + n.type : '/empty')),
        depth: n.depth,
        variant: { states, value: n.artValue },
        clip: box.clip,
      };
      pieces.push(piece);
      if (n.type !== 'me' && n.skin && n.art) {
        const overlay = getArt(n.art);
        if (overlay) pieces.push({ ...piece, id: '/art/' + n.id, node: n.id, art: overlay, hash: n.art });
      }
    }
    if (t) {
      const frame = { ...t, ...box.content, clip: box.clip };
      if (readOnly || n.type !== 'input') texts.push(frame);
    }
  }
  return { pieces, texts };
}
