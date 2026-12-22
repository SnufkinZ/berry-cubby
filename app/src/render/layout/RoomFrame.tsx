/**
 * Content column (docs/ui/design_renderer.md §5.3): a room is laid out in a
 * column `min(available width, 480)` wide, centered; the room's background
 * fills the space around it. Insets from the shell's chrome pad the scrolling
 * content, so it scrolls under the chrome but never ends under it
 * (docs/ui/design_navigation.md §4.6).
 */
import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, ScrollView, View, type ScrollViewInstance } from 'react-native';

import { useTheme } from '../../design/theme';
import type { RoomKind } from '../../protocol/index.ts';
import { appClock } from '../../time/appClock';

export const CONTENT_MAX_WIDTH = 480;
/** Width-dependent rules are checked at this column width. */
export const CONTENT_MIN_WIDTH = 320;

export interface Insets {
  top: number;
  bottom: number;
}

export function columnWidth(available: number): number {
  return Math.min(available, CONTENT_MAX_WIDTH);
}

function isNight(hours: { from: number; to: number }, now = appClock.date()): boolean {
  const h = now.getHours();
  return hours.from > hours.to ? h >= hours.from || h < hours.to : h >= hours.from && h < hours.to;
}

export function useRoomBackground(kind: RoomKind): string {
  const theme = useTheme();
  if (kind !== 'her') return theme.semantic['surface-page'];
  return isNight(theme.herRoom.nightHours) ? theme.herRoom.night.bg : theme.herRoom.day.bg;
}

/** How long scrolling must be quiet before it counts as stopped. */
const SCROLL_SETTLE_MS = 250;

/** An inner block scroll can yield the current touch to the native page at its edge. */
export const PageScrollEnabled = createContext<((enabled: boolean) => void) | undefined>(undefined);

export function RoomFrame({
  kind,
  scroll,
  insets,
  onScrollActivity,
  scrollTopToken,
  initialScrollY,
  onScrollY,
  onViewportHeight,
  scrollThrottle = 100,
  edgeToEdge = false,
  keyboardInsets = false,
  background: given,
  children,
}: {
  kind: RoomKind;
  scroll: boolean;
  insets?: Insets;
  onScrollActivity?: (active: boolean) => void;
  scrollTopToken?: number;
  /** Where to start scrolled to (restored once the content is tall enough). */
  initialScrollY?: number;
  onScrollY?: (y: number, awaitingRestore: boolean) => void;
  onViewportHeight?: (height: number) => void;
  scrollThrottle?: number;
  edgeToEdge?: boolean;
  /** iOS: scrolls a focused field clear of the keyboard. */
  keyboardInsets?: boolean;
  /** Shown behind the content and until it is drawn; the room kind's colour by default. */
  background?: string;
  children: ReactNode;
}) {
  const kindBackground = useRoomBackground(kind);
  const background = given ?? kindBackground;
  const web = Platform.OS === 'web';
  const [available, setAvailable] = useState(0);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [scrollEnabled, setEnabled] = useState(true);
  const setScrollEnabled = useCallback((enabled: boolean) => {
    if (scrollRef.current?.setNativeProps) scrollRef.current.setNativeProps({ scrollEnabled: enabled });
    else setEnabled(enabled);
  }, []);
  const pendingRestore = useRef(initialScrollY || undefined);
  const wasBase = useRef(initialScrollY !== undefined);
  const viewport = useRef(0);
  const content = useRef(0);
  const tryRestore = useCallback(() => {
    const y = pendingRestore.current;
    if (y === undefined || !viewport.current || content.current - viewport.current < y) return;
    pendingRestore.current = undefined;
    scrollRef.current?.scrollTo({ y, animated: false });
  }, []);
  useLayoutEffect(() => {
    if (!edgeToEdge) return;
    const base = initialScrollY !== undefined;
    if (!base) pendingRestore.current = undefined;
    else if (!wasBase.current) {
      // A covered base can lose its native scroll offset even while it remains mounted.
      pendingRestore.current = initialScrollY || undefined;
      tryRestore();
    }
    wasBase.current = base;
  }, [edgeToEdge, initialScrollY, tryRestore]);
  const lastScrollTopToken = useRef(scrollTopToken);
  useEffect(() => {
    if (scrollTopToken === undefined) return;
    if (scrollTopToken && scrollTopToken !== lastScrollTopToken.current) {
      pendingRestore.current = undefined;
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    }
    lastScrollTopToken.current = scrollTopToken;
  }, [scrollTopToken]);
  useEffect(
    () => () => {
      if (settle.current) clearTimeout(settle.current);
    },
    [],
  );
  const column = (
    <View
      style={{
        width: '100%',
        alignItems: 'center',
        backgroundColor: background,
        paddingTop: insets?.top ?? 0,
        paddingBottom: insets?.bottom ?? 0,
        flexGrow: 1,
      }}
      onLayout={web ? undefined : (e) => setAvailable(e.nativeEvent.layout.width)}
      testID="room-frame"
    >
      {/* A hidden web route measures zero. CSS keeps its content mounted under the top page. */}
      {web || available > 0 ? (
        <View style={web ? { width: '100%', maxWidth: CONTENT_MAX_WIDTH } : { width: columnWidth(available) }}>
          {children}
        </View>
      ) : null}
    </View>
  );
  if (!scroll) return column;
  const onScroll = (e: { nativeEvent: { contentOffset: { y: number } } }) => {
    const y = e.nativeEvent.contentOffset.y;
    // A wheel, keyboard or assistive scroll can move the page without beginning a drag.
    if (edgeToEdge && y > 0) pendingRestore.current = undefined;
    const awaitingRestore = pendingRestore.current !== undefined;
    if (!awaitingRestore || edgeToEdge) onScrollY?.(y, awaitingRestore);
    if (!onScrollActivity) return;
    if (!settle.current) onScrollActivity(true);
    else clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      settle.current = null;
      onScrollActivity(false);
    }, SCROLL_SETTLE_MS);
  };
  const onContentSizeChange = (w: number, h: number) => {
    if (web && w === 0 && h === 0) return;
    content.current = h;
    tryRestore();
  };
  return (
    <ScrollView
      ref={scrollRef}
      testID={edgeToEdge ? 'block-page-scroll' : undefined}
      nestedScrollEnabled
      automaticallyAdjustKeyboardInsets={keyboardInsets}
      contentInsetAdjustmentBehavior={edgeToEdge ? 'never' : undefined}
      automaticallyAdjustContentInsets={edgeToEdge ? false : undefined}
      scrollEnabled={scrollEnabled}
      style={{ flex: 1, backgroundColor: background }}
      contentContainerStyle={{ flexGrow: 1 }}
      onScroll={onScroll}
      onScrollBeginDrag={edgeToEdge ? () => { pendingRestore.current = undefined; } : undefined}
      onContentSizeChange={onContentSizeChange}
      onLayout={(e) => {
        const { height } = e.nativeEvent.layout;
        if (web && height === 0) return;
        viewport.current = height;
        onViewportHeight?.(viewport.current);
        tryRestore();
      }}
      scrollEventThrottle={scrollThrottle}
    >
      <PageScrollEnabled.Provider value={setScrollEnabled}>{column}</PageScrollEnabled.Provider>
    </ScrollView>
  );
}
