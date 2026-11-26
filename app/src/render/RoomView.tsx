/**
 * Mounting rooms (docs/ui/design_renderer.md §4.5, §5.1;
 * docs/ui/design_navigation.md §4.4, §4.6).
 *
 * `PageView` draws one page instance of a room whose session (connection and
 * node store) lives elsewhere, as the shell keeps it. `RoomView` is the
 * standalone form: it opens the room itself and shows its root page. Until
 * the first snapshot arrives only the room's background shows.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import type { SharedValue } from 'react-native-reanimated';

import type { LogicLayer, PageInstanceId, Problem, RoomKind, RoomRef, Segment } from '../protocol/index.ts';
import { RoomContext, type RoomContextValue } from './context';
import { RoomFrame, type Insets } from './layout/RoomFrame';
import type { ArrangePage } from './blocks/useArrange';
import { BlockPageLoader } from './blocks/BlockPageLoader';
import { NodeView } from './registry';
import { RoomSession } from './session';
import { Button, Text } from '../design/components';
import { useT } from '../i18n';

export interface PageViewProps {
  session: RoomSession;
  arrange?: ArrangePage;
  instance: PageInstanceId;
  kind: RoomKind;
  /** The page scrolls vertically (default). Off when the room is embedded in a scrolling screen. */
  scroll?: boolean;
  insets?: Insets;
  /** Drawn above the page's content, inside the content column; receives the page's `title`. */
  header?: (title: Segment[] | string | undefined, blocks: boolean) => ReactNode;
  meTap?: RoomContextValue['meTap'];
  onScrollActivity?: (active: boolean) => void;
  /** Each change scrolls the page back to the top. */
  scrollTopToken?: number;
  initialScrollY?: number;
  onScrollY?: (y: number) => void;
}

export function PageView({
  session,
  arrange,
  instance,
  kind,
  scroll = true,
  insets,
  header,
  meTap,
  onScrollActivity,
  scrollTopToken,
  initialScrollY,
  onScrollY,
}: PageViewProps) {
  const { store } = session;
  const suspended = useSyncExternalStore(session.subscribeStatus, session.isSuspended);
  const t = useT();
  const ctx = useMemo<RoomContextValue>(
    () => ({ store, kind, report: session.report, dev: __DEV__, channel: session.channel, meTap }),
    [store, kind, session, meTap],
  );
  const root = useSyncExternalStore(store.subscribeRoot, () => store.getRoot(instance));
  const rootNode = useSyncExternalStore(
    (l) => (root ? store.subscribeNode(root, l) : () => {}),
    () => (root ? store.getNode(root) : undefined),
  );
  const blocks = useSyncExternalStore(store.subscribeTree, () => store.blocks);
  const lastScrollY = useRef(initialScrollY ?? 0);
  const scrollTarget = useRef<SharedValue<number> | null>(null);
  const attachScroll = useCallback((target: SharedValue<number> | null) => {
    scrollTarget.current = target;
    target?.set(lastScrollY.current);
  }, []);
  const [viewportHeight, setViewportHeight] = useState(0);
  const frameInsets = blocks && insets && !suspended ? { top: insets.top, bottom: 0 } : insets;
  const title = rootNode?.type === 'page' ? (rootNode.props.title as Segment[] | string | undefined) ?? undefined : undefined;
  return (
    <RoomContext.Provider value={ctx}>
      <RoomFrame
        kind={kind}
        scroll={scroll}
        insets={frameInsets}
        onScrollActivity={onScrollActivity}
        scrollTopToken={scrollTopToken}
        initialScrollY={initialScrollY}
        onViewportHeight={setViewportHeight}
        onScrollY={blocks ? (y) => {
          lastScrollY.current = y;
          scrollTarget.current?.set(y);
          onScrollY?.(y);
        } : onScrollY}
      >
        {header?.(title, blocks)}
        {suspended ? <>
          <Text>{t('rooms.suspended')}</Text>
          <Button onPress={session.retry}>{t('rooms.retry')}</Button>
        </> : root && blocks ? (
          <BlockPageLoader
            key={root}
            root={root}
            arrange={arrange}
            openPortal={(room, page) => session.openPortal(instance, room, page)}
            scrollTarget={scroll ? attachScroll : undefined}
            topInset={insets?.top}
            bottomInset={insets?.bottom}
            viewportHeight={scroll ? viewportHeight : undefined}
          />
        ) : root ? <NodeView id={root} parentType="room" /> : null}
      </RoomFrame>
    </RoomContext.Provider>
  );
}

export interface RoomViewProps {
  room: RoomRef;
  kind: RoomKind;
  logic: LogicLayer;
  onProblem?: (p: Problem) => void;
  scroll?: boolean;
  /** The page to show; rooms without `<page>` have one page, `main`. */
  page?: string;
}

const STANDALONE_INSTANCE = 'p1';

export function RoomView({ room, kind, logic, onProblem, scroll = true, page = 'main' }: RoomViewProps) {
  const [session] = useState(() => new RoomSession());
  useEffect(() => {
    session.setProblemListener(onProblem);
  }, [session, onProblem]);

  // Reopen only when the room itself changes, not when a parent passes an equal ref.
  const roomId = room.id;
  useEffect(() => {
    session.open(logic, roomId);
    session.setPages([{ instance: STANDALONE_INSTANCE, page, params: {} }]);
    return () => session.close();
  }, [logic, roomId, page, session]);

  return <PageView session={session} instance={STANDALONE_INSTANCE} kind={kind} scroll={scroll} />;
}
