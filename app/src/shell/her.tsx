/**
 * Her in the shell (docs/ui/design_navigation.md §5.6–5.7): the figure that
 * peeks in from a screen edge, the floating dialog that opens when she (or
 * any `me` node) is tapped, and the message parts the dialog shares with
 * Chat.
 */
import { useMemo, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  Pressable,
  Text as RNText,
  TextInput,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Bubble, Me, Text } from '../design/components';
import { Icon } from '../design/icons';
import { NATIVE, usePop, useTransition } from '../design/motion';
import { useTheme, useTypography } from '../design/theme';
import { chrome, radius, space, withAlpha } from '../design/tokens';
import { useDirection, useT } from '../i18n';
import { columnWidth } from '../render/layout/RoomFrame';
import { HEADER_ROW, useBottomInset } from './chrome';
import { DEFAULT_FIGURE, ROOMS, WORLD } from './config';
import { useMessages, type Message } from './conversation';
import { pageOf } from './navigation';
import { useShell } from './ShellProvider';

const FIGURE = 96;
/** How much of her shows: a head and a shoulder (§5.6). */
const PEEK = 44;
/** What remains while she ducks. */
const SLIVER = 8;
const TOUCH_HEIGHT = 64;

/** Whether the page on top shows her figure (§5.6). */
export function useFigureVisible(): boolean {
  const shell = useShell();
  const top = shell.top?.entry;
  if (!top || top.kind !== 'room' || top.sheet) return false;
  if (ROOMS[top.room]?.kind === 'her') return false;
  return !shell.dialogOpen && !shell.keyboardUp;
}

export function PeekingFigure() {
  const shell = useShell();
  const t = useT();
  const safe = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const dir = useDirection();
  const visible = useFigureVisible();
  const bottomInset = useBottomInset(shell.onBase);
  const ducked = useTransition(shell.scrolling ? 1 : 0, 'gentle', 'easeOut', true);
  const top = shell.top?.entry;
  if (!visible || top?.kind !== 'room') return null;
  const pos = ROOMS[top.room]?.figure ?? DEFAULT_FIGURE;
  const bandTop = safe.top + HEADER_ROW;
  const bandBottom = height - bottomInset;
  const y = bandTop + Math.max(0, Math.min(1, pos.at)) * Math.max(0, bandBottom - bandTop - FIGURE);
  // `start`/`end` follow the reading direction.
  const physicalEnd = (pos.edge === 'end') === (dir === 'ltr');
  const away = PEEK - SLIVER;
  return (
    <Animated.View
      pointerEvents={shell.scrolling ? 'none' : 'box-none'}
      style={{
        position: 'absolute',
        top: y,
        [physicalEnd ? 'right' : 'left']: 0,
        width: PEEK,
        height: FIGURE,
        overflow: 'hidden',
        transform: [{ translateX: ducked.interpolate({ inputRange: [0, 1], outputRange: [0, physicalEnd ? away : -away] }) }],
      }}
    >
      <Pressable
        role="button"
        aria-label={t('shell.talk_to_her', { name: shell.herName })}
        onPress={shell.showDialog}
        style={{ position: 'absolute', top: (FIGURE - TOUCH_HEIGHT) / 2, width: PEEK, height: TOUCH_HEIGHT }}
      />
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, [physicalEnd ? 'left' : 'right']: 0, width: FIGURE }}>
        <Me size="l" />
      </View>
    </Animated.View>
  );
}

// ─── messages ──────────────────────────────────────────────────────────────

export function MessageBubble({ m }: { m: Message }) {
  const s = useTheme().semantic;
  const type = useTypography('body');
  if (m.from === 'her') {
    return (
      <View style={{ alignSelf: 'flex-start', maxWidth: '85%' }}>
        <Bubble>
          <Text>{m.text}</Text>
        </Bubble>
      </View>
    );
  }
  return (
    <View
      style={{
        alignSelf: 'flex-end',
        maxWidth: '85%',
        backgroundColor: s['action-primary'],
        borderRadius: radius.l,
        borderTopEndRadius: radius.s,
        paddingHorizontal: space.m,
        paddingVertical: space.s + space.xs,
      }}
    >
      <RNText style={{ ...type, color: s['ink-on-accent'] }}>{m.text}</RNText>
    </View>
  );
}

/** Text input, microphone (not yet) and send; `extra` adds buttons at the end. */
export function Composer({ onSend, extra }: { onSend: (text: string) => void; extra?: React.ReactNode }) {
  const t = useT();
  const s = useTheme().semantic;
  const type = useTypography('body');
  const [draft, setDraft] = useState('');
  const send = () => {
    if (!draft.trim()) return;
    onSend(draft);
    setDraft('');
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
      <TextInput
        aria-label={t('shell.message_label')}
        placeholder={t('shell.message_placeholder')}
        placeholderTextColor={s['ink-muted']}
        value={draft}
        onChangeText={setDraft}
        onSubmitEditing={send}
        returnKeyType="send"
        style={{
          ...type,
          flex: 1,
          minHeight: 44,
          color: s.ink,
          backgroundColor: s['surface-raised'],
          borderRadius: radius.full,
          borderWidth: 1.5,
          borderColor: s['control-border'],
          paddingHorizontal: space.m,
          paddingVertical: space.s,
        }}
      />
      <RoundButton icon="mic" label={t('shell.voice')} disabled />
      <RoundButton icon="send" label={t('shell.send')} onPress={send} disabled={!draft.trim()} primary />
      {extra}
    </View>
  );
}

export function RoundButton({
  icon,
  label,
  onPress,
  disabled,
  primary,
}: {
  icon: 'mic' | 'send' | 'expand' | 'close';
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  const s = useTheme().semantic;
  const bg = disabled ? s['surface-sunken'] : primary ? s['action-primary'] : s['action-soft'];
  const fg = disabled ? s['ink-disabled'] : primary ? s['ink-on-accent'] : s['action-soft-ink'];
  return (
    <Pressable
      role="button"
      aria-label={label}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={icon} size={20} color={fg} />
    </Pressable>
  );
}

// ─── the floating dialog (§5.7) ────────────────────────────────────────────

const FADE = 0.2;

/** A history item that fades out as it scrolls into the history's top edge (§5.7). */
function Fading({ scrollY, fade, children }: { scrollY: Animated.Value; fade: number; children: React.ReactNode }) {
  const [y, setY] = useState<number | null>(null);
  const opacity = y === null ? 1 : scrollY.interpolate({ inputRange: [y - fade, y], outputRange: [1, 0], extrapolate: 'clamp' });
  return (
    <Animated.View onLayout={(e) => setY(e.nativeEvent.layout.y)} style={{ opacity }}>
      {children}
    </Animated.View>
  );
}

export function FloatingDialog() {
  const shell = useShell();
  if (!shell.dialogOpen) return null;
  return <DialogBody />;
}

function DialogBody() {
  const shell = useShell();
  const t = useT();
  const s = useTheme().semantic;
  const safe = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const messages = useMessages(shell.conversation);
  const pop = usePop();
  const scroll = useRef<ScrollViewInstance>(null);
  const [scrollY] = useState(() => new Animated.Value(0));
  const scrim = withAlpha(s[chrome.scrim.color], chrome.scrim.opacity);
  const historyMax = height * 0.6;
  const fade = historyMax * FADE;
  const col = columnWidth(width);

  const hide = shell.hideDialog;
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => g.dy > 12 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderRelease: (_, g) => {
          if (g.dy > 80) hide();
        },
      }),
    [hide],
  );

  const top = shell.top?.entry;
  const context = top?.kind === 'room' ? { room: top.room, page: pageOf(WORLD, top) ?? '' } : { room: top?.kind ?? '', page: '' };

  return (
    <View style={{ position: 'absolute', inset: 0 }} aria-modal role="dialog" aria-label={t('shell.talk_to_her', { name: shell.herName })}>
      <Animated.View style={{ position: 'absolute', inset: 0, backgroundColor: scrim, opacity: pop.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' }) }}>
        <Pressable role="button" aria-label={t('shell.dialog_close')} onPress={shell.hideDialog} style={{ flex: 1 }} />
      </Animated.View>
      <Animated.View
        {...pan.panHandlers}
        style={{
          position: 'absolute',
          bottom: safe.bottom + space.m,
          alignSelf: 'center',
          width: col,
          paddingHorizontal: space.m,
          gap: space.s,
          opacity: pop.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
          transform: [{ translateY: pop.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }],
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.s }}>
          <View style={{ flex: 1, maxHeight: historyMax }}>
            <Animated.ScrollView
              ref={scroll}
              contentContainerStyle={{ gap: space.s, paddingTop: fade }}
              onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: NATIVE })}
              scrollEventThrottle={16}
              showsVerticalScrollIndicator={false}
              onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
            >
              {messages.length ? (
                messages.map((m) => (
                  <Fading key={m.id} scrollY={scrollY} fade={fade}>
                    <MessageBubble m={m} />
                  </Fading>
                ))
              ) : (
                <Bubble>
                  <Text>{t('shell.chat_empty')}</Text>
                </Bubble>
              )}
            </Animated.ScrollView>
          </View>
          <Me size="l" />
        </View>
        <Composer
          onSend={(text) => shell.conversation.send(text, context)}
          extra={<RoundButton icon="expand" label={t('shell.dialog_open_chat')} onPress={shell.openChat} />}
        />
      </Animated.View>
    </View>
  );
}
