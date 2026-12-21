/**
 * The demo's bar and its next line (design_agent §4.10): where the demo is,
 * the ways out, short hints, and the line the viewer sends with a tap.
 *
 * Where a composer shows (the chat, her dialog), the bar sits in it with the
 * next line, so it covers nothing. Elsewhere it floats above the dock, or at
 * the bottom where there is no dock, and the viewer can drag it aside.
 */
import { useEffect, useState } from 'react';
import { Animated, PanResponder, Platform, Pressable, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { currentCharacter } from '../agent/appMind';
import { Button, Text } from '../design/components';
import { useTheme } from '../design/theme';
import { radius, space } from '../design/tokens';
import { useT } from '../i18n';
import { DEMO } from '../profile/profile';
import { lastBuildAt, useBuildMarks } from '../shell/builds';
import { DOCK_GAP, DOCK_HEIGHT } from '../shell/chromeGeometry';
import { ROOMS } from '../shell/config';
import { useActivity } from '../shell/conversation';
import { dockSlots, useRegistry } from '../shell/registry';
import { useShell } from '../shell/ShellProvider';
import { nextLine, restartDemo, sendFollowUp, sendLine, takenRecording, useDemo, useOwnKey } from './session';

function save() {
  const taken = takenRecording(currentCharacter().id);
  if (!taken || Platform.OS !== 'web') return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(taken)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${taken.language}.json` });
  a.click();
  URL.revokeObjectURL(url);
}

/** Whether a composer is on screen: the bar then sits in it instead of floating. */
function useComposerShown() {
  const shell = useShell();
  return shell.dialogOpen || shell.top?.entry.kind === 'chat';
}

interface DragLimits {
  /** How far the bar may go to either side, up and down, in points. */
  x: number;
  up: number;
  down: number;
}

/** Where the viewer dragged the floating bar, kept across pages for the app session. */
const dragged = { x: 0, y: 0 };
/** How far it may go on this screen, kept up to date by the bar. */
const dragLimits: DragLimits = { x: 0, up: 0, down: 0 };

/** Lets the viewer drag the floating bar aside; taps still reach its buttons. */
function dragResponder(offset: Animated.ValueXY) {
  const settle = () => {
    offset.setOffset({ x: 0, y: 0 });
    offset.setValue({ ...dragged });
  };
  return PanResponder.create({
    // Taking part from the start lets the bar claim a drag on the web too.
    onStartShouldSetPanResponderCapture: () => false,
    // A drag of a few points moves the bar; anything less is a tap.
    onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) + Math.abs(g.dy) > 6,
    onPanResponderGrant: () => {
      offset.setOffset({ ...dragged });
      offset.setValue({ x: 0, y: 0 });
    },
    onPanResponderMove: (_, g) => offset.setValue({ x: g.dx, y: g.dy }),
    onPanResponderRelease: (_, g) => {
      const l = dragLimits;
      dragged.x = Math.max(-l.x, Math.min(l.x, dragged.x + g.dx));
      dragged.y = Math.max(-l.up, Math.min(l.down, dragged.y + g.dy));
      settle();
    },
    onPanResponderTerminate: settle,
  });
}

/** The floating bar, where no composer shows. */
export function DemoBar() {
  const shell = useShell();
  const inComposer = useComposerShown();
  const safe = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // Above the dock, so the top of her rooms stays clear for what she builds there.
  const bottom = safe.bottom + (shell.onBase ? DOCK_GAP + DOCK_HEIGHT + space.s : space.m);
  const [offset] = useState(() => new Animated.ValueXY(dragged));
  useEffect(() => {
    Object.assign(dragLimits, { x: Math.max(0, width / 2 - 80), up: Math.max(0, height - bottom - 120), down: bottom - space.s });
  }, [width, height, bottom]);
  const [pan] = useState(() => dragResponder(offset));
  if (!DEMO || inComposer) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', bottom, start: 0, end: 0, alignItems: 'center', zIndex: 90 }}>
      <Animated.View
        {...pan.panHandlers}
        style={{ alignItems: 'center', gap: space.xs, maxWidth: 380, marginHorizontal: space.m, transform: offset.getTranslateTransform(), cursor: 'grab', userSelect: 'none' } as object}
      >
        <DemoHints floating />
        <DemoStrip floating />
      </Animated.View>
    </View>
  );
}

/** The bar itself: the demo's place and the ways out. */
function DemoStrip({ floating }: { floating?: boolean }) {
  const demo = useDemo();
  const t = useT();
  const s = useTheme().semantic;
  const shell = useShell();
  const ended = demo.phase === 'done' || demo.phase === 'off';
  const label = demo.recording ? t('demo.recording') : t('demo.label');
  const sent = demo.phase === 'playing' || demo.phase === 'moving' || demo.phase === 'following' || demo.phase === 'waiting';
  const where = demo.phase === 'missing' ? t('demo.missing') : t('demo.progress', { line: Math.min(demo.line + (sent ? 1 : 0), demo.total), total: demo.total });
  const toChat = () => (shell.onBase ? shell.dockTap('chat') : shell.openChat());
  return (
    <View
      role="toolbar"
      aria-label={label}
      style={{
        // On a narrow screen the buttons go to a second row, each on one line.
        flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', alignSelf: 'center',
        gap: space.xs, paddingHorizontal: space.m, paddingVertical: space.xs,
        borderRadius: radius.l, backgroundColor: s['surface-raised'], borderWidth: 1, borderColor: s['control-border'],
      }}
    >
      {floating ? <Text color="muted" aria-hidden>⋮⋮</Text> : null}
      <Text role="label">{label}</Text>
      <Text color="muted">{where}</Text>
      {floating && demo.phase === 'ready' ? (
        <Button size="small" tone="primary" onPress={toChat}>{t('demo.to_line')}</Button>
      ) : null}
      {demo.recording && demo.phase === 'done' ? (
        <Button size="small" tone="primary" onPress={save}>{t('demo.save')}</Button>
      ) : null}
      <Button size="small" tone={ended ? 'soft' : 'ghost'} onPress={restartDemo}>{t('demo.restart')}</Button>
      {demo.recording ? null : (
        <Button size="small" tone={ended ? 'primary' : 'ghost'} onPress={useOwnKey}>{t('demo.own_key')}</Button>
      )}
    </View>
  );
}

/** When the viewer last had each room on screen, for this app session. */
const visited = new Map<string, number>();

/**
 * A room she finished building in, other than the one on screen and not
 * visited since, with its name. A page the viewer cannot reach keeps the
 * dock's mark, but the hint does not send them back for it.
 */
function useBuiltElsewhere(): { room: string; title: string } | null {
  const shell = useShell();
  useRegistry();
  const marks = useBuildMarks();
  const top = shell.top?.entry;
  const here = top?.kind === 'room' && !shell.dialogOpen ? top.room : null;
  useEffect(() => {
    if (!here) return;
    visited.set(here, Date.now());
    return () => void visited.set(here, Date.now());
  }, [here]);
  for (const room of marks) {
    if (room === here) continue;
    const at = lastBuildAt(room);
    if (at === undefined || at <= (visited.get(room) ?? 0)) continue;
    const label = dockSlots().find((d) => d.room === room)?.label ?? ROOMS[room]?.title;
    if (label) return { room, title: shell.text(label) };
  }
  return null;
}

/** A short hint above the bar, with a button if it has one. */
function Hint({ text, action, onAction }: { text: string; action?: string; onAction?: () => void }) {
  const s = useTheme().semantic;
  return (
    <View
      role="status"
      style={{
        flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: space.s, maxWidth: 380,
        paddingHorizontal: space.m, paddingVertical: space.s,
        borderRadius: radius.m, backgroundColor: s['surface-raised'], borderWidth: 1, borderColor: s['control-border'],
      }}
    >
      <Text role="caption" color="muted" style={{ flexShrink: 1 }}>{text}</Text>
      {action && onAction ? <Button size="small" tone="soft" onPress={onAction}>{action}</Button> : null}
    </View>
  );
}

/**
 * The hints above the bar: the app's notice alone, or else where she built
 * and what the demo is doing now (a recorded follow-up, or how to begin).
 */
function DemoHints({ floating }: { floating?: boolean }) {
  const demo = useDemo();
  const t = useT();
  const shell = useShell();
  const built = useBuiltElsewhere();
  const name = shell.herName;
  if (demo.note) return <Hint text={t(`demo.${demo.note}`, { name })} />;
  if (demo.recording) return null;
  const open = () => {
    if (!built) return;
    if (shell.dialogOpen) shell.hideDialog();
    if (shell.onBase && dockSlots().some((d) => d.room === built.room)) shell.dockTap(built.room);
    else shell.openRoom(built.room);
  };
  const now = demo.followingUp ? t('demo.hint_follow_up')
    : demo.phase === 'ready' && demo.line === 0 ? t(floating ? 'demo.hint_start_away' : 'demo.hint_start', { name })
    : null;
  if (!built && !now) return null;
  return (
    <View style={{ gap: space.xs }}>
      {built ? <Hint text={t('demo.hint_built', { name, room: built.title })} action={t('demo.open_room')} onAction={open} /> : null}
      {now ? <Hint text={now} /> : null}
    </View>
  );
}

/**
 * The demo above a composer: the hint, the bar and the next line, which a tap
 * sends. `inDialog` says which composer this is, so only the one on top shows it.
 */
export function DemoLine({ onSend, inDialog = false }: { onSend: (text: string) => void; inDialog?: boolean }) {
  const demo = useDemo();
  const t = useT();
  const s = useTheme().semantic;
  const shell = useShell();
  // Only once her last bubble has arrived, not when the model is done.
  const busy = useActivity(shell.conversation) !== 'none';
  const line = DEMO && demo.phase === 'ready' && !busy ? nextLine() : undefined;
  // A follow-up of the line goes by itself, a moment after her last bubble.
  const follow = DEMO && demo.phase === 'following' && !busy && shell.dialogOpen === inDialog;
  useEffect(() => {
    if (!follow) return;
    const timer = setTimeout(() => sendFollowUp(onSend), 900);
    return () => clearTimeout(timer);
  }, [follow, onSend]);
  if (!DEMO || shell.dialogOpen !== inDialog) return null;
  return (
    <View style={{ gap: space.s }}>
      <DemoHints />
      <DemoStrip />
      {line ? (
        <Pressable
          role="button"
          aria-label={t('demo.send_line', { line })}
          onPress={() => void sendLine(onSend)}
          style={{
            alignSelf: 'flex-end', maxWidth: '90%', paddingHorizontal: space.m, paddingVertical: space.s,
            borderRadius: radius.l, backgroundColor: s['action-soft'], borderWidth: 1.5, borderColor: s['accent-her'],
          }}
        >
          <Text color="muted">{t('demo.tap_to_send')}</Text>
          <Text>{line}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
