/**
 * Content column (docs/ui/design_renderer.md §5.3): a room is laid out in a
 * column `min(available width, 480)` wide, centered; the room's background
 * fills the space around it.
 */
import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { useTheme } from '../../design/theme';
import type { RoomKind } from '../../protocol/index.ts';

export const CONTENT_MAX_WIDTH = 480;
/** Width-dependent rules are checked at this column width. */
export const CONTENT_MIN_WIDTH = 320;

export function columnWidth(available: number): number {
  return Math.min(available, CONTENT_MAX_WIDTH);
}

function isNight(hours: { from: number; to: number }, now = new Date()): boolean {
  const h = now.getHours();
  return hours.from > hours.to ? h >= hours.from || h < hours.to : h >= hours.from && h < hours.to;
}

export function useRoomBackground(kind: RoomKind): string {
  const theme = useTheme();
  if (kind !== 'her') return theme.semantic['surface-page'];
  return isNight(theme.herRoom.nightHours) ? theme.herRoom.night.bg : theme.herRoom.day.bg;
}

export function RoomFrame({ kind, scroll, children }: { kind: RoomKind; scroll: boolean; children: ReactNode }) {
  const background = useRoomBackground(kind);
  const [available, setAvailable] = useState(0);
  const column = (
    <View
      style={{ width: '100%', alignItems: 'center', backgroundColor: background }}
      onLayout={(e) => setAvailable(e.nativeEvent.layout.width)}
      testID="room-frame"
    >
      {available > 0 ? <View style={{ width: columnWidth(available) }}>{children}</View> : null}
    </View>
  );
  if (!scroll) return column;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: background }} contentContainerStyle={{ flexGrow: 1 }}>
      {column}
    </ScrollView>
  );
}
