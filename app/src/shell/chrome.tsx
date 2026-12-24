/**
 * Page chrome (docs/ui/design_navigation.md §5.5): the header row that scrolls with the page, and the floating back button.
 */
import { Pressable, Text as NativeText, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '../design/components';
import { Icon } from '../design/icons';
import { useTheme } from '../design/theme';
import { chrome, shadow, space, withAlpha } from '../design/tokens';
import { useDirection, useT } from '../i18n';
import { DOCK_GAP, DOCK_HEIGHT } from './chromeGeometry';
import { ProfileMenu } from './ProfileMenu';
import { useShell } from './ShellProvider';

export { DOCK_HEIGHT, DOCK_GAP } from './chromeGeometry';
export const HEADER_ROW = 56;

/** The room's bottom inset (§4.6). */
export function useBottomInset(onBase: boolean): number {
  const safe = useSafeAreaInsets();
  return onBase ? safe.bottom + DOCK_GAP + DOCK_HEIGHT + space.m : safe.bottom + space.l;
}

/** The header row (§5.5): part of the page's scrolling content. */
export function HeaderRow({ title, spoken, profile, reserveBack, onHeight, arranging, onArrange }: {
  /** A shell screen's title; a room's pages show none (§5.5). */
  title?: string;
  /** A room's or page's title, for screen readers only. */
  spoken?: string;
  profile: boolean;
  reserveBack: boolean;
  onHeight?: (height: number) => void;
  arranging?: boolean;
  onArrange?: () => void;
}) {
  const shell = useShell();
  const t = useT();
  return (
    <View onLayout={onHeight && ((e) => onHeight(e.nativeEvent.layout.height))} style={{ minHeight: HEADER_ROW, flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.m }}>
      {reserveBack ? <View style={{ width: 44 }} /> : null}
      <View style={{ flex: 1 }}>
        {title ? <Text role="title">{title}</Text> : spoken ? (
          <NativeText accessibilityRole="header" style={{ width: 1, height: 1, overflow: 'hidden', opacity: 0 }}>{spoken}</NativeText>
        ) : null}
      </View>
      {arranging ? (
        <Pressable key="done" accessibilityRole="button" accessibilityLabel={t('shell.arrange_done')} style={{ minHeight: 44, justifyContent: 'center' }} onPress={onArrange}>
          <Text>{t('shell.arrange_done')}</Text>
        </Pressable>
      ) : profile ? (
        <ProfileMenu key={onArrange ? "arrange" : "profile"} onProfile={shell.openProfile} onRooms={shell.openRooms} onArrange={onArrange} />
      ) : null}
    </View>
  );
}

/** The floating back button on sub-pages (§5.5): stays while the page scrolls. */
export function BackButton() {
  const shell = useShell();
  const t = useT();
  const s = useTheme().semantic;
  const safe = useSafeAreaInsets();
  const dir = useDirection();
  return (
    <Pressable
      role="button"
      aria-label={t('shell.back')}
      onPress={shell.back}
      style={{
        position: 'absolute',
        top: safe.top + (HEADER_ROW - 44) / 2,
        start: space.m,
        width: 44,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: withAlpha(s[chrome.button.color], chrome.button.opacity),
          boxShadow: shadow.s,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="back" color={s.ink} mirrored={dir === 'rtl'} />
      </View>
    </Pressable>
  );
}

