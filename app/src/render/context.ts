import { createContext, useContext, useSyncExternalStore } from 'react';

import type { NodeId, Problem, RenderNode, RoomKind } from '../protocol/index.ts';
import type { RoomChannel } from './adapter';
import type { InputView, NodeStore } from './store';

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
  /** A music wall's tap opens its score sheet (design_music §4.4); absent outside the shell. */
  wallTap?: (node: string) => { onPress: () => void; label: string } | undefined;
}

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
