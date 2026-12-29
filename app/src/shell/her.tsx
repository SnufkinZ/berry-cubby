/**
 * Her in the shell (docs/ui/design_navigation.md §5.6–5.7): the figure that
 * peeks from an edge or stands in a room, the dialog that opens when she (or
 * any `me` node) is tapped, and the message parts the dialog shares with
 * Chat.
 */
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  Text as RNText,
  TextInput,
  View,
  useWindowDimensions,
  type KeyDownEvent,
  type ScrollViewInstance,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Bubble, Button, Me, Text } from '../design/components';
import { helplineUrl } from '../agent/crisis/helplines';
import type { MemoryAct } from '../agent/memory/acts';
import { Icon } from '../design/icons';
import { NATIVE, usePop, useReducedMotion, useTransition } from '../design/motion';
import { useTheme, useTypography } from '../design/theme';
import { chrome, motion, radius, shadow, space, withAlpha } from '../design/tokens';
import { useDirection, useT } from '../i18n';
import { columnWidth } from '../render/layout/RoomFrame';
import { BodyGestureArea } from './BodyGestureArea';
import { HEADER_ROW, useBottomInset } from './chrome';
import { atPointer, bodyBox, PEEK_WIDTH, STANDING, stepBody, type Band, type BodyAction, type BodyPlacement, type Point } from './body';
import { finishBuilds, useBuildFocus, type Focus } from './builds';
import { ROOMS, WORLD } from './config';
import { ActivityRow } from './activity';
import { type Message, type SystemItem } from './conversation';
import { useShownMessages } from './debugMode';
import { pageOf } from './navigation';
import { tested } from './tested';
import { useShell } from './ShellProvider';
import { herOver, useTold } from './told';
import { Attachments, SentPictures, usePictureDrafts } from './pictures';
import { StickerView } from './StickerView';
import { KeyboardImages } from './KeyboardImages';
import type { PictureRef } from '../agent/pictures/pictures';
import type { SentSticker } from '../agent/stickers/book';
import type { Kept } from '../agent/stickers/library';
import { keepPictures } from './sendPicture';
import { DEMO } from '../profile/profile';
import { DemoLine } from '../demo/DemoBar';

const webTouch = Platform.OS === 'web' ? { touchAction: 'none' as const } : {};

/** Standing beside a piece of her work, on the side with more room, its feet at the piece's foot. */
export function besideWork(at: Focus, band: Band): BodyPlacement {
  const gap = 4;
  const right = at.x + at.w / 2 < band.width / 2;
  const left = right ? at.x + at.w + gap : at.x - STANDING - gap;
  const top = at.y + at.h - STANDING;
  const x = Math.min(1, Math.max(0, left / Math.max(1, band.width - STANDING)));
  const y = Math.min(1, Math.max(0, (top - band.top) / Math.max(1, band.bottom - band.top - STANDING)));
  return { x: band.rtl ? 1 - x : x, y };
}

/** Her figure over a page that is a live one. Everywhere else the engine draws her (world engine §5.6). */
export function CompanionBody() {
  const shell = useShell();
  const over = useTold(herOver);
  const top = shell.top?.entry;
  if (shell.onBase || top?.kind !== 'room' || top.sheet || ROOMS[top.room]?.kind === 'her' || shell.dialogOpen || shell.keyboardUp || over !== shell.top?.key) return null;
  return <MovableBody key={shell.top?.key} room={top.room} />;
}

function MovableBody({ room }: { room: string }) {
  const shell = useShell();
  const body = shell.body;
  const state = useSyncExternalStore(body.subscribe, () => body.state(room));
  const t = useT();
  const colors = useTheme().semantic;
  const safe = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const rtl = useDirection() === 'rtl';
  const bottom = height - useBottomInset(shell.onBase);
  const top = safe.top + Math.max(HEADER_ROW, shell.headerHeight);
  const band = useMemo(() => ({ width, top, bottom, rtl }), [width, top, bottom, rtl]);
  const [drag, setDrag] = useState<Point | null>(null);
  const [menu, setMenu] = useState(false);
  const suppressTap = useRef(false);
  // While she builds here, she stands beside her work; this is not a move (block world §5.10.1).
  const focus = useBuildFocus(room);
  const reducedMotion = useReducedMotion();
  const working = focus && !drag && !state.pinned && !reducedMotion ? besideWork(focus, band) : undefined;
  const placement = drag ? atPointer(drag, band, false) : working ?? state.placement;
  const box = bodyBox(placement, band);
  const peeking = 'edge' in placement;
  const peekLeft = peeking && (placement.edge === 'start') !== rtl;
  const scrolling = shell.scrolling && !drag;
  const duck = useTransition(scrolling ? 1 : 0, 'gentle', 'easeOut', true);
  const reduced = useReducedMotion();
  const [position] = useState(() => new Animated.ValueXY({ x: box.left, y: box.top - top }));
  const y = box.top - top;
  const duckOffset = peeking ? duck.interpolate({
    inputRange: [0, 1], outputRange: [0, (peekLeft ? -1 : 1) * (PEEK_WIDTH - 8)],
  }) : 0;
  const opacity = peeking ? 1 : duck.interpolate({ inputRange: [0, 1], outputRange: [1, 0.3] });

  useLayoutEffect(() => {
    const toValue = { x: box.left, y };
    if (drag || reduced) {
      position.setValue(toValue);
      return;
    }
    const walks = state.movedBy === 'her' || !!focus;
    const [x1, y1, x2, y2] = walks ? motion.easeOut : motion.spring;
    const animation = Animated.timing(position, {
      toValue, duration: walks ? motion.gentle : motion.base,
      easing: Easing.bezier(x1, y1, x2, y2), useNativeDriver: NATIVE,
    });
    animation.start();
    return () => animation.stop();
  }, [box.left, y, drag, state.movedBy, reduced, position, focus]);

  // PanResponder stores these callbacks. Only pointer events read or write the gesture ref.
  // eslint-disable-next-line react-hooks/refs
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponderCapture: () => { suppressTap.current = false; return false; },
    onMoveShouldSetPanResponderCapture: (_, g) => Math.hypot(g.dx, g.dy) > 6 && !menu,
    onPanResponderGrant: (e) => {
      suppressTap.current = true;
      // Moving her ends her build at once.
      finishBuilds();
      if (!state.pinned) setDrag({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });
    },
    onPanResponderMove: (e) => {
      if (!state.pinned) setDrag({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });
    },
    onPanResponderRelease: (e) => {
      if (!state.pinned) body.drag(room, atPointer({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }, band, true));
      setDrag(null);
    },
    onPanResponderTerminate: () => setDrag(null),
  }), [body, room, band, state.pinned, menu]);

  const action = (name: string) => {
    if (name === 'activate') shell.showDialog();
    if (name === 'pin' || name === 'unpin') body.pin(room, name === 'pin');
    if (name === 'start' || name === 'end' || name === 'up' || name === 'down') body.drag(room, stepBody(state.placement, name));
  };
  const actions: BodyAction[] = state.pinned ? ['unpin'] : ['start', 'end', 'up', 'down', 'pin'];
  const pinAction = state.pinned ? 'unpin' : 'pin';
  const talk = t('shell.talk_to_her', { name: shell.herName });
  const showMenu = () => { suppressTap.current = true; setMenu(true); };
  // Web screen readers and keyboard users can use the same operations as native custom actions.
  const webKeys = Platform.OS === 'web' ? {
    'aria-description': t('shell.body_keys'),
    onKeyDown: (e: KeyDownEvent) => {
      const { key, shiftKey } = e.nativeEvent;
      if (key === 'ContextMenu' || (key === 'F10' && shiftKey)) {
        e.preventDefault();
        showMenu();
        return;
      }
      const arrows: Record<string, BodyAction> = { ArrowLeft: rtl ? 'end' : 'start', ArrowRight: rtl ? 'start' : 'end', ArrowUp: 'up', ArrowDown: 'down' };
      if (arrows[key]) {
        e.preventDefault();
        action(arrows[key]);
      }
      if (key === 'Enter' || key === ' ') suppressTap.current = false;
    },
  } : {};

  return (
    <>
      <View
        pointerEvents={scrolling ? 'none' : 'box-none'}
        style={{ position: 'absolute', top, bottom: height - bottom, left: 0, right: 0, direction: 'ltr', overflow: 'hidden' }}
      >
        <Animated.View
          {...pan.panHandlers}
          style={{ position: 'absolute', start: 0, top: 0, width: box.width, height: box.height, overflow: 'hidden', ...webTouch,
            transform: position.getTranslateTransform() }}
        >
          <Animated.View style={{ flex: 1, opacity, transform: [{ translateX: duckOffset }] }}>
            <Pressable
              {...webKeys}
              testID="companion-body"
              role="button"
              aria-label={state.pinned ? t('shell.body_pinned_label', { name: shell.herName }) : talk}
              accessibilityHint={t(Platform.OS === 'web' ? 'shell.body_keys' : 'shell.body_hint')}
              accessibilityActions={actions.map((name) => ({ name, label: t(`shell.body_${name}`) }))}
              onAccessibilityAction={(e) => action(e.nativeEvent.actionName)}
              onPress={() => { if (!suppressTap.current) shell.showDialog(); }}
              delayLongPress={500}
              onLongPress={showMenu}
              style={{ flex: 1, ...webTouch }}
            >
              {!scrolling && <BodyGestureArea />}
              <View pointerEvents="none" style={{ position: 'absolute', top: 0, ...(peeking && peekLeft ? { end: 0 } : { start: 0 }) }}>
                <Me size={peeking ? 'l' : 'm'} />
              </View>
              {state.pinned && <View pointerEvents="none" style={{ alignSelf: 'center', backgroundColor: colors['surface-raised'], borderRadius: radius.full, padding: space.xs }}>
                <Icon name="pin" color={colors.ink} size={16} />
              </View>}
            </Pressable>
          </Animated.View>
        </Animated.View>
      </View>
      {menu && (
        <Modal transparent visible onRequestClose={() => setMenu(false)} animationType="none">
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <Pressable role="button" aria-label={t('shell.dialog_close')} onPress={() => setMenu(false)} style={{ position: 'absolute', inset: 0 }} />
            <Pressable
              role="button"
              onPress={() => {
                action(pinAction);
                setMenu(false);
              }}
              style={{ backgroundColor: colors['surface-raised'], borderRadius: radius.m, padding: space.m, boxShadow: shadow.m }}
            >
              <Text role="label">{t(`shell.body_${pinAction}`)}</Text>
            </Pressable>
          </View>
        </Modal>
      )}
    </>
  );
}

// ─── messages ──────────────────────────────────────────────────────────────

/** The last message that is not a line of the system's. */
export const lastShown = (messages: Message[]) => messages.findLast((m) => m.from !== 'system')?.id;

/** `last`: nothing came after it, so the user's own message says how far it got. */
export function MessageBubble({ m, last, onHold }: { m: Message; last?: boolean; onHold?: () => void }) {
  const s = useTheme().semantic;
  const type = useTypography('body');
  if (m.from === 'system') return <SystemRow m={m} />;
  if (m.from === 'her' && m.sticker) return <StickerView sticker={m.sticker} onHold={onHold} />;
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
    <View style={{ alignSelf: 'flex-end', maxWidth: '85%', alignItems: 'flex-end', gap: space.xs }}>
    {m.pictures?.length ? <SentPictures pictures={m.pictures} onHold={onHold} /> : null}
    {m.sticker ? <StickerView sticker={m.sticker} own onHold={onHold} /> : null}
    {m.text ? <View
      style={{
        backgroundColor: s['action-primary'],
        borderRadius: radius.l,
        borderTopEndRadius: radius.s,
        paddingHorizontal: space.m,
        paddingVertical: space.s + space.xs,
      }}
    >
      <RNText style={{ ...type, color: s['ink-on-accent'] }}>{m.text}</RNText>
    </View> : null}
    <Receipt m={m} last={!!last} />
    </View>
  );
}

function Receipt({ m, last }: { m: Extract<Message, { from: 'user' }>; last: boolean }) {
  const shell = useShell();
  const t = useT();
  if (m.failed) {
    const why = m.failed === 'unreachable' ? (m.state === 'read' ? 'broken' : 'undelivered') : m.failed.replace(/-/g, '_');
    return (
      <Pressable role="button" onPress={() => shell.conversation.retry(m.id)} style={{ paddingVertical: space.xs, minHeight: 32, justifyContent: 'center' }}>
        <Text role="caption" color="danger" align="end">{t(`shell.message_${why}`, { name: shell.herName })}</Text>
      </Pressable>
    );
  }
  return last && m.state ? <Text role="caption" color="muted" align="end">{t(`shell.message_${m.state}`)}</Text> : null;
}

/** A system item, styled as the system and never as her (navigation §4.7). */
function SystemRow({ m }: { m: Extract<Message, { from: 'system' }> }) {
  const shell = useShell();
  const t = useT();
  const s = useTheme().semantic;
  if (m.item.kind === 'consent' || m.item.kind === 'undo') return <DeedRow item={m.item} />;
  if (m.item.kind === 'notifications') return <NotificationsRow state={m.item.state} />;
  if (m.item.kind === 'helpline') return <HelplineCard lines={m.item.lines} />;
  if (m.item.kind === 'memory') return <MemoryActRow act={m.item.act} />;
  if (m.item.kind !== 'notice') return null;
  const { code, retry } = m.item;
  const toSettings = code === 'no-key' || code === 'bad-key';
  return (
    <View
      role="status"
      style={{ alignSelf: 'center', maxWidth: '92%', gap: space.xs, alignItems: 'center', paddingVertical: space.xs, paddingHorizontal: space.m, borderRadius: radius.m, backgroundColor: s['surface-sunken'] }}
    >
      <Text role="caption" color="muted" align="center">{t(`shell.notice_${code.replace(/-/g, '_')}`, { name: shell.herName })}</Text>
      {toSettings || retry ? (
        <View style={{ flexDirection: 'row', gap: space.s }}>
          {toSettings ? <Button size="small" tone="soft" onPress={shell.openSettings}>{t('shell.notice_open_settings')}</Button> : null}
          {retry ? <Button size="small" tone="ghost" onPress={() => shell.conversation.retry(retry)}>{t('shell.notice_retry')}</Button> : null}
        </View>
      ) : null}
    </View>
  );
}

/** Debug mode: what she just did with her memory. She never sees this line. */
function MemoryActRow({ act }: { act: MemoryAct }) {
  const t = useT();
  return (
    <View testID="memory-act" style={{ alignSelf: 'center', maxWidth: '92%' }}>
      <Text role="caption" color="muted" align="center">{t(`shell.memory_act_${act.op}`, { target: act.target, text: act.text ?? '' })}</Text>
    </View>
  );
}

/** Something she did or asks to do, worded by the system, with its buttons (navigation §4.7). */
function HelplineCard({ lines }: { lines: { name: string; contact: string }[] }) {
  const t = useT();
  const s = useTheme().semantic;
  return (
    <View
      role="status"
      testID="helpline-item"
      style={{ alignSelf: 'center', maxWidth: '92%', gap: space.xs, alignItems: 'center', padding: space.m, borderRadius: radius.m, backgroundColor: s['surface-sunken'] }}
    >
      <Text align="center">{t('shell.notice_helpline')}</Text>
      {lines.map((l) => (
        <View key={l.contact} style={{ alignItems: 'center', gap: space.xs }}>
          <Text role="caption" color="muted" align="center">{l.name}</Text>
          <View style={{ flexDirection: 'row' }}><Button size="small" tone="soft" onPress={() => void Linking.openURL(helplineUrl(l.contact)).catch(() => undefined)}>{l.contact}</Button></View>
        </View>
      ))}
    </View>
  );
}

function NotificationsRow({ state }: { state: Extract<SystemItem, { kind: 'notifications' }>['state'] }) {
  const shell = useShell();
  const t = useT();
  const s = useTheme().semantic;
  return (
    <View
      role="status"
      testID="notifications-item"
      style={{ alignSelf: 'center', maxWidth: '92%', gap: space.xs, alignItems: 'center', paddingVertical: space.s, paddingHorizontal: space.m, borderRadius: radius.m, backgroundColor: s['surface-sunken'] }}
    >
      <Text role="caption" align="center">{t('shell.notify_ask', { name: shell.herName })}</Text>
      {state === 'open' ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
          <Button size="small" tone="soft" onPress={() => void shell.conversation.allowNotifications(true)}>{t('shell.consent_allow')}</Button>
          <Button size="small" tone="ghost" onPress={() => void shell.conversation.allowNotifications(false)}>{t('shell.notify_not_now')}</Button>
        </View>
      ) : <Text role="caption" color="muted" align="center">{t(`shell.notify_${state}`)}</Text>}
    </View>
  );
}

function DeedRow({ item }: { item: Extract<SystemItem, { kind: 'consent' | 'undo' }> }) {
  const shell = useShell();
  const t = useT();
  const s = useTheme().semantic;
  const deed = item.kind === 'consent' ? item.about : item.deed;
  const name = shell.herName;
  const value = (v: unknown) =>
    v === null || v === undefined || v === '' ? t('shell.deed_none') : v === true ? t('shell.deed_yes') : v === false ? t('shell.deed_no') : String(v);
  const ask = item.kind === 'consent' ? '_ask' : '';
  const title = deed.kind === 'room' ? (deed.title !== undefined ? { text: deed.title } : ROOMS[deed.room]?.title) : undefined;
  const line = deed.kind === 'room'
    ? t(`shell.${deed.act ? `deed_${deed.act}` : deed.tells ? 'deed_code' : 'deed_room'}${ask}`, { name, room: title ? shell.text(title) : deed.room })
    : deed.kind === 'dock' ? t('shell.deed_dock', { name })
    : t(`shell.deed_${deed.op}${ask}`, { name, type: t(`shell.deed_type_${deed.type}`), title: deed.title });
  const open = item.state === 'open';
  return (
    <View
      role="status"
      testID={`${item.kind}-item`}
      style={{ alignSelf: 'center', maxWidth: '92%', gap: space.xs, alignItems: 'center', paddingVertical: space.s, paddingHorizontal: space.m, borderRadius: radius.m, backgroundColor: s['surface-sunken'] }}
    >
      <Text role="caption" align="center">{line}</Text>
      {deed.kind === 'room' && deed.tells ? <Text role="caption" align="center">{deed.tells}</Text> : null}
      {deed.kind === 'record' ? deed.changes.map((c) => (
        <Text key={c.field} role="caption" color="muted" align="center">
          {t('shell.deed_field', { field: t(`shell.deed_field_${c.field}`), from: value(c.from), to: value(c.to) })}
        </Text>
      )) : null}
      {item.kind === 'consent' ? <Text role="caption" color="muted" align="center">{`${name}: ${item.question}`}</Text> : null}
      {open && item.kind === 'undo' && item.restore ? <Text role="caption" color="muted" align="center">{t('shell.deed_restore_note')}</Text> : null}
      {!open ? (
        <Text role="caption" color="muted" align="center">{t(item.kind === 'consent' ? `shell.consent_${item.state}` : `shell.deed_${item.state}`)}</Text>
      ) : item.kind === 'consent' ? (
        <View style={{ flexDirection: 'row', gap: space.s }}>
          <Button size="small" tone="soft" onPress={() => shell.conversation.answer(item.request, true)}>{t('shell.consent_allow')}</Button>
          <Button size="small" tone="ghost" onPress={() => shell.conversation.answer(item.request, false)}>{t('shell.consent_decline')}</Button>
        </View>
      ) : (
        <View style={{ flexDirection: 'row' }}>
          <Button size="small" tone="ghost" onPress={() => shell.conversation.undo(item.notice)}>{t(item.restore ? 'shell.deed_restore' : 'shell.deed_undo')}</Button>
        </View>
      )}
    </View>
  );
}

/** Text input, microphone (not yet) and send; `extra` adds buttons at the end. */
/** `inDialog`: this composer is in her dialog, not the chat. */
export function Composer({ onSend, extra, inDialog }: { onSend: (text: string, pictures?: PictureRef[], sticker?: SentSticker) => void; extra?: React.ReactNode; inDialog?: boolean }) {
  const t = useT();
  const s = useTheme().semantic;
  const type = useTypography('body');
  const { conversation } = useShell();
  const [draft, setDraft] = useState('');
  const pictures = usePictureDrafts();
  const ready = !!draft.trim() || pictures.drafts.length > 0;
  const send = async () => {
    if (!ready || pictures.busy) return;
    if (!pictures.drafts.length) {
      onSend(draft);
      setDraft('');
      return;
    }
    const kept = await pictures.keep();
    if (!kept) return;
    onSend(draft, kept);
    setDraft('');
  };
  /** At once, on its own: what is being written stays. */
  const sendKept = (kept: Kept) => {
    if (kept.kind === 'sticker') onSend('', undefined, kept.sticker);
    else void keepPictures([kept.picture]).then((refs) => onSend('', refs)).catch((error) => console.warn('[stickers] not sent', error));
  };
  return (
    <View style={{ gap: space.s }}>
    <DemoLine onSend={onSend} inDialog={inDialog} />
    <Attachments pictures={pictures} onSticker={sendKept} />
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
      {DEMO ? null : <RoundButton icon="image" label={t('shell.picture_add')} onPress={pictures.toggle} />}
      <KeyboardImages onImage={(uri) => { if (!DEMO) void pictures.add([uri]); }} style={{ flex: 1 }}>
      <TextInput
        ref={inDialog ? undefined : (field) => { tested.field = field; }}
        aria-label={t('shell.message_label')}
        placeholder={t('shell.message_placeholder')}
        placeholderTextColor={s['ink-muted']}
        value={draft}
        onChangeText={(text) => { setDraft(text); if (text.trim()) conversation.composing(); }}
        onSubmitEditing={() => void send()}
        returnKeyType="send"
        style={{
          ...type,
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
      </KeyboardImages>
      {ready || DEMO ? null : <RoundButton icon="mic" label={t('shell.voice')} disabled />}
      {ready || DEMO ? <RoundButton icon="send" label={t('shell.send')} onPress={() => void send()} disabled={!ready || pictures.busy} primary /> : null}
      {extra}
    </View>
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
  icon: 'mic' | 'image' | 'send' | 'expand' | 'close';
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
  const messages = useShownMessages(shell.conversation);
  const lastId = lastShown(messages);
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
      {/* Neither platform resizes the window for the keyboard, so the dialog makes room itself. */}
      <KeyboardAvoidingView testID="dialog-frame" behavior="padding" pointerEvents="box-none" style={{ flex: 1, justifyContent: 'flex-end', paddingTop: safe.top }}>
      <Animated.View
        {...pan.panHandlers}
        style={{
          flexShrink: 1,
          marginBottom: shell.keyboardUp ? space.s : safe.bottom + space.m,
          alignSelf: 'center',
          width: col,
          paddingHorizontal: space.m,
          gap: space.s,
          opacity: pop.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
          transform: [{ translateY: pop.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }],
        }}
      >
        <View style={{ flexDirection: 'row', flexShrink: 1, gap: space.s }}>
          <View style={{ flex: 1, maxHeight: historyMax }}>
            <Animated.ScrollView
              ref={scroll}
              contentContainerStyle={{ gap: space.s, paddingTop: fade, flexGrow: 1, justifyContent: 'flex-end' }}
              onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: NATIVE })}
              scrollEventThrottle={16}
              showsVerticalScrollIndicator={false}
              onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
            >
              {messages.length ? (
                messages.map((m) => (
                  <Fading key={m.id} scrollY={scrollY} fade={fade}>
                    <MessageBubble m={m} last={m.id === lastId} />
                  </Fading>
                ))
              ) : (
                <Bubble>
                  <Text>{t('shell.chat_empty')}</Text>
                </Bubble>
              )}
              <ActivityRow />
            </Animated.ScrollView>
          </View>
          <View style={{ alignSelf: 'flex-end' }}>
            <Me size="l" />
          </View>
        </View>
        <Composer
          inDialog
          onSend={(text, pictures, sticker) => shell.conversation.send(text, context, pictures, sticker)}
          extra={<RoundButton icon="expand" label={t('shell.dialog_open_chat')} onPress={shell.openChat} />}
        />
      </Animated.View>
      </KeyboardAvoidingView>
    </View>
  );
}
