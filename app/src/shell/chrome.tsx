/**
 * Page chrome (docs/ui/design_navigation.md §5.4–5.5): the floating dock,
 * the header row that scrolls with the page, and the floating back button.
 */
import { BlurView } from 'expo-blur';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Platform, Pressable, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '../design/components';
import { Icon } from '../design/icons';
import { useTransition } from '../design/motion';
import { useTheme } from '../design/theme';
import { chrome, radius, shadow, space, withAlpha } from '../design/tokens';
import { useDirection, useT } from '../i18n';
import { columnWidth } from '../render/layout/RoomFrame';
import { DOCK, MAX_DOCK_SLOTS, ROOMS } from './config';
import { useShell } from './ShellProvider';

export const DOCK_HEIGHT = 64;
/** Space between the dock and the bottom safe area. */
export const DOCK_GAP = space.m;
export const HEADER_ROW = 56;
const ITEM = 48;
const ACTIVE = 52;

/** Whether the dock may blur what is behind it (§5.4). */
function useBlurAllowed(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceTransparencyEnabled?.()
      .then((v) => alive && setReduced(v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceTransparencyChanged', (v: boolean) => setReduced(v));
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  // Android's blur is not dependable; it gets the solid tint.
  return Platform.OS !== 'android' && !reduced;
}

/** The room's bottom inset (§4.6). */
export function useBottomInset(onBase: boolean): number {
  const safe = useSafeAreaInsets();
  return onBase ? safe.bottom + DOCK_GAP + DOCK_HEIGHT + space.m : safe.bottom + space.l;
}

export function Dock() {
  const shell = useShell();
  const t = useT();
  const theme = useTheme();
  const s = theme.semantic;
  const safe = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const dir = useDirection();
  const blur = useBlurAllowed();
  const hidden = useTransition(shell.onBase ? 0 : 1, 'base', 'easeOut', true);
  const [tip, setTip] = useState<string | null>(null);
  useEffect(() => {
    if (!tip) return;
    const id = setTimeout(() => setTip(null), 1500);
    return () => clearTimeout(id);
  }, [tip]);

  const top = shell.top?.entry;
  const items = [
    ...DOCK.filter((d) => ROOMS[d.room])
      .slice(0, MAX_DOCK_SLOTS)
      .map((d) => ({ id: d.room, icon: d.icon, label: shell.text(d.label), active: top?.kind === 'room' && top.room === d.room })),
    { id: 'chat', icon: 'chat' as const, label: t('shell.chat'), active: top?.kind === 'chat' },
  ];
  const fill = blur ? chrome.dock : chrome.dockSolid;
  const w = columnWidth(width) - space.m * 2;
  return (
    <Animated.View
      pointerEvents={shell.onBase ? 'box-none' : 'none'}
      aria-hidden={!shell.onBase}
      style={{
        position: 'absolute',
        bottom: safe.bottom + DOCK_GAP,
        alignSelf: 'center',
        width: w,
        height: DOCK_HEIGHT,
        opacity: hidden.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
        transform: [{ translateY: hidden.interpolate({ inputRange: [0, 1], outputRange: [0, DOCK_HEIGHT + DOCK_GAP + safe.bottom] }) }],
      }}
    >
      <View
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: radius.full,
          overflow: 'hidden',
          boxShadow: shadow.m,
        }}
      >
        {blur ? <BlurView intensity={40} tint="light" style={{ position: 'absolute', inset: 0 }} /> : null}
        <View style={{ position: 'absolute', inset: 0, backgroundColor: withAlpha(s[fill.color], fill.opacity) }} />
      </View>
      <View
        role="tablist"
        aria-label={t('shell.dock')}
        style={{ flex: 1, flexDirection: 'row', direction: dir, alignItems: 'center', justifyContent: 'space-around', paddingHorizontal: space.s }}
      >
        {items.map((it) => (
          <Pressable
            key={it.id}
            role="tab"
            aria-label={it.label}
            aria-selected={it.active}
            onPress={() => shell.dockTap(it.id)}
            onLongPress={() => setTip(it.label)}
            style={{ width: ITEM, height: ITEM, alignItems: 'center', justifyContent: 'center' }}
          >
            <View
              style={
                it.active
                  ? {
                      width: ACTIVE,
                      height: ACTIVE,
                      borderRadius: ACTIVE / 2,
                      backgroundColor: s['surface-raised'],
                      boxShadow: shadow.m,
                      alignItems: 'center',
                      justifyContent: 'center',
                      transform: [{ translateY: -12 }],
                    }
                  : undefined
              }
            >
              <Icon name={it.icon} color={it.active ? s['accent-highlight'] : s['ink-muted']} />
            </View>
          </Pressable>
        ))}
      </View>
      {tip ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            bottom: DOCK_HEIGHT + space.s,
            alignSelf: 'center',
            backgroundColor: s['surface-raised'],
            borderRadius: radius.s,
            paddingHorizontal: space.s,
            paddingVertical: space.xs,
            boxShadow: shadow.s,
          }}
        >
          <Text role="label">{tip}</Text>
        </View>
      ) : null}
    </Animated.View>
  );
}

/** The header row (§5.5): part of the page's scrolling content. */
export function HeaderRow({ title, profile, reserveBack, onHeight }: { title?: string; profile: boolean; reserveBack: boolean; onHeight?: (height: number) => void }) {
  const shell = useShell();
  const t = useT();
  const s = useTheme().semantic;
  return (
    <View onLayout={onHeight && ((e) => onHeight(e.nativeEvent.layout.height))} style={{ minHeight: HEADER_ROW, flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.m }}>
      {reserveBack ? <View style={{ width: 44 }} /> : null}
      <View style={{ flex: 1 }}>{title ? <Text role="title">{title}</Text> : null}</View>
      {profile ? (
        <Pressable
          role="button"
          aria-label={t('shell.profile')}
          onPress={shell.openProfile}
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
        >
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: s['action-soft'],
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="person" size={20} color={s['action-soft-ink']} />
          </View>
        </Pressable>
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

