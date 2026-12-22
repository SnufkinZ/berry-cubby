/**
 * Page chrome (docs/ui/design_navigation.md §5.4–5.5): the floating dock,
 * the header row that scrolls with the page, and the floating back button.
 */
import { BlurView } from 'expo-blur';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Platform, Pressable, Text as NativeText, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { blockPt, columnBlocks, halfPt } from '../blocks/grid';
import { useRoomBlocks } from '../render/session';
import { speed } from '../render/speed';
import { Text } from '../design/components';
import { Icon } from '../design/icons';
import { useTransition } from '../design/motion';
import { useTheme } from '../design/theme';
import { chrome, radius, shadow, space, withAlpha } from '../design/tokens';
import { useDirection, useT } from '../i18n';
import { columnWidth } from '../render/layout/RoomFrame';
import { ChromeArt } from './ChromeArt';
import { useBlockChromeLook } from './blockChromeLook';
import { DOCK_GAP, DOCK_HEIGHT, dockCentre } from './chromeGeometry';
import { MAX_DOCK_SLOTS } from './config';
import { dockSlots, useRegistry } from './registry';
import { roomUsesBlocks } from './roomHistory';
import { useBuildMarks } from './builds';
import { ProfileMenu } from './ProfileMenu';
import { useShell } from './ShellProvider';

export { DOCK_HEIGHT, DOCK_GAP } from './chromeGeometry';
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
  const { width, scale } = useWindowDimensions();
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
  const topRoom = top?.kind === 'room' ? top.room : undefined;
  const blockDock = useRoomBlocks(topRoom ? shell.sessionFor(topRoom) : null, !!topRoom && roomUsesBlocks(topRoom)) &&
    !(top?.kind === 'room' && top.sheet && Platform.OS !== 'web');
  const { pack, art, variant } = useBlockChromeLook();
  const pixel = blockDock && variant === 'pixel' ? art : undefined;
  useRegistry();
  const built = useBuildMarks();
  const items = [
    ...dockSlots()
      .slice(0, MAX_DOCK_SLOTS)
      .map((d) => ({ id: d.room, icon: d.icon, herArt: d.art, label: shell.text(d.label), active: top?.kind === 'room' && top.room === d.room })),
    { id: 'chat', icon: 'chat' as const, herArt: undefined, label: t('shell.chat'), active: top?.kind === 'chat' },
  ];
  const fill = blur ? chrome.dock : chrome.dockSolid;
  const w = Math.max(0, columnWidth(width) - space.m * 2);
  const block = blockPt(scale);
  const grid = columnBlocks(w, scale);
  const gridWidth = grid.blocks * block;
  const gridHeight = Math.floor(DOCK_HEIGHT / block);
  const tileBlocks = Math.floor(ITEM / block);
  const gridLeft = (w - gridWidth) / 2;
  const gridTop = (DOCK_HEIGHT - gridHeight * block) / 2;
  const index = items.findIndex(item => item.active);
  const centre = dockCentre(w, items.length, Math.max(0, index), dir === 'rtl');
  const pixelLeft = gridLeft + Math.round((centre - gridLeft) / block - tileBlocks / 2) * block;
  const slideTo = pixel ? pixelLeft : centre - ACTIVE / 2;
  const tileX = useTransition(slideTo, 'base', 'spring', true);
  return (
    <Animated.View
      testID={pixel ? 'dock-pixel' : 'dock-smooth'}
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
      {pixel && grid.blocks > 0 ? (
        <View pointerEvents="none" style={{
          position: 'absolute', left: gridLeft, top: gridTop, boxShadow: shadow.m,
        }}>
          <ChromeArt art={pixel.bar} pack={pack} unit={block} w={grid.blocks} h={gridHeight} />
        </View>
      ) : (
        <View pointerEvents="none" style={{
          position: 'absolute', inset: 0, borderRadius: radius.full, overflow: 'hidden',
          borderWidth: blockDock ? 1 : 0, borderColor: s.line, boxShadow: shadow.m,
        }}>
          {blur ? <BlurView intensity={40} tint="light" style={{ position: 'absolute', inset: 0 }} /> : null}
          <View style={{ position: 'absolute', inset: 0, backgroundColor: withAlpha(s[fill.color], fill.opacity) }} />
        </View>
      )}
      {blockDock && index >= 0 && (
        <Animated.View pointerEvents="none" style={{
          position: 'absolute', left: 0, top: pixel ? gridTop + Math.round((gridHeight - tileBlocks) / 2) * block : (DOCK_HEIGHT - ACTIVE) / 2 - 12,
          transform: [{ translateX: tileX }],
          ...(pixel ? {} : { width: ACTIVE, height: ACTIVE, borderRadius: ACTIVE / 2, backgroundColor: s['surface-raised'], boxShadow: shadow.m }),
        }}>
          {pixel && <ChromeArt art={pixel.tab} pack={pack} unit={block} w={tileBlocks} h={tileBlocks} />}
        </Animated.View>
      )}
      <View
        role="tablist"
        aria-label={t('shell.dock')}
        style={{ flex: 1, flexDirection: 'row', direction: dir, alignItems: 'center', justifyContent: 'space-around', paddingHorizontal: space.s }}
      >
        {items.map((it) => {
          const name = it.id === 'me' ? 'her' : it.id === 'today' || it.id === 'chat' ? it.id : undefined;
          const glyph = blockDock && name ? art?.icons[name] : undefined;
          const unread = it.id === 'chat' && shell.unread;
          return (
            <Pressable
              key={it.id}
              role="tab"
              aria-label={unread ? t('shell.dock_unread', { label: it.label, name: shell.herName }) : built.has(it.id) ? t('shell.dock_built', { label: it.label, name: shell.herName }) : it.label}
              aria-selected={it.active}
              onPress={(e) => { speed.tapped(e?.nativeEvent?.timestamp); shell.dockTap(it.id); }}
              onLongPress={() => setTip(it.label)}
              style={{ width: ITEM, height: ITEM, alignItems: 'center', justifyContent: 'center' }}
            >
              <View
                style={
                  it.active && !blockDock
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
                    : blockDock && it.active && !pixel ? { transform: [{ translateY: -12 }] } : undefined
                }
              >
                {it.herArt && pack
                  ? <ChromeArt art={it.herArt} pack={pack} unit={halfPt(scale)} />
                  : glyph && art
                  ? <ChromeArt art={glyph} pack={pack} unit={halfPt(scale)} ink={it.active ? art.inkActive : art.inkMuted} />
                  : <Icon name={it.icon} color={it.active ? s['accent-highlight'] : s['ink-muted']} />}
              </View>
              {built.has(it.id) && !it.active ? (
                // Her build waits in this room (block world §5.10.1).
                <View testID="dock-built" pointerEvents="none" style={{
                  position: 'absolute', top: ITEM / 2 - 14, right: ITEM / 2 - 15, width: 6, height: 6,
                  backgroundColor: s['accent-her'], borderWidth: 1, borderColor: s['surface-raised'],
                }} />
              ) : null}
              {unread ? (
                <View testID="dock-unread" pointerEvents="none" style={{
                  position: 'absolute', top: ITEM / 2 - 16, right: ITEM / 2 - 17, width: 10, height: 10,
                  borderRadius: blockDock ? 0 : 5, backgroundColor: s['status-danger'], borderWidth: 1, borderColor: s['surface-raised'],
                }} />
              ) : null}
            </Pressable>
          );
        })}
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

