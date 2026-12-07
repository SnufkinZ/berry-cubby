import { createContext, useContext, useSyncExternalStore } from 'react';

import type { Art } from '../blocks/types';
import type { NodeId, Problem, RenderNode, RoomKind } from '../protocol/index.ts';
import type { RoomChannel } from './adapter';
import type { InputView, NodeStore } from './store';
import type { CanvasBuild } from './blocks/CanvasEffects';

export interface RoomContextValue {
  store: NodeStore;
  channel: RoomChannel;
  kind: RoomKind;
  /** Reports a problem once per distinct node, code and detail. */
  report: (p: Problem) => void;
  /** Development builds label placeholders. */
  dev: boolean;
  /** Tapping a `me` node opens the floating dialog (design_navigation §4.5); absent outside the shell. */
  meTap?: { onPress: () => void; label: string };
  /** A music wall's tap opens its music page; `light` is where its light stands now, in blocks, or null (design_music §4.4). */
  wallTap?: (node: string) => { onPress: () => void; label: string; light: () => number | null } | undefined;
  /** The page a playing music wall shows, in place of its first (design_music §4.4); absent outside the shell. */
  wallPage?: (hash: string) => Art | undefined;
  /** Her builds waiting for the page shown (design_block_world §5.10.1); absent outside the shell. */
  build?: PageBuilds;
}

/** The page's side of her builds; the canvas adds how to place a node. */
export type PageBuilds = Omit<CanvasBuild, 'parentOf' | 'columns' | 'focus'> & {
  /** In window points. */
  focus(at: { x: number; y: number; w: number; h: number } | null): void;
};

export const RoomContext = createContext<RoomContextValue | null>(null);

export function useRoom(): RoomContextValue {
  const ctx = useContext(RoomContext);
  if (!ctx) throw new Error('useRoom outside RoomView');
  return ctx;
}

export function useNode(id: NodeId): RenderNode | undefined {
  const { store } = useRoom();
  return useSyncExternalStore(
    (l) => store.subscribeNode(id, l),
    () => store.getNode(id),
  );
}

export function useInputView(id: NodeId): InputView | undefined {
  const { store } = useRoom();
  return useSyncExternalStore(
    (l) => store.subscribeNode(id, l),
    () => store.getInputView(id),
  );
}
