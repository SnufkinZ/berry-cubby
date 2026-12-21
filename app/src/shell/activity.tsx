/** What she is doing now, at the foot of the conversation (navigation §4.7): typing, at work, or out of reach. */
import { useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';

import { Bubble, Me, Text } from '../design/components';
import { NATIVE, useReducedMotion } from '../design/motion';
import { useTheme } from '../design/theme';
import { space } from '../design/tokens';
import { useFormat, useT } from '../i18n';
import { appClock } from '../time/appClock';
import { useActivity, useDoing } from './conversation';
import { useShell } from './ShellProvider';

/** 0 to 1 over and over; still when motion is reduced. */
function useLoop(ms: number): Animated.Value {
  const still = useReducedMotion();
  const [value] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(Animated.timing(value, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: NATIVE }));
    loop.start();
    return () => {
      loop.stop();
      value.setValue(0);
    };
  }, [value, ms, still]);
  return value;
}

function Dots() {
  const s = useTheme().semantic;
  const loop = useLoop(1200);
  return (
    <View style={{ flexDirection: 'row', gap: space.xs, height: 20, alignItems: 'center' }}>
      {[0, 1, 2].map((i) => (
        <Animated.View key={i} style={{
          width: 8, height: 8, borderRadius: 4, backgroundColor: s['ink-muted'],
          transform: [{ translateY: loop.interpolate({ inputRange: [0, 0.12 * i + 0.01, 0.12 * i + 0.16, 0.12 * i + 0.32, 1], outputRange: [0, 0, -6, 0, 0] }) }],
        }} />
      ))}
    </View>
  );
}

/** She bobs while three blocks are laid, one after another. */
function Building() {
  const s = useTheme().semantic;
  const loop = useLoop(2000);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.xs }}>
      <Animated.View style={{ transform: [{ rotate: loop.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: ['0deg', '8deg', '0deg', '8deg', '0deg'] }) }] }}>
        <Me size="s" />
      </Animated.View>
      {[0, 1, 2].map((i) => (
        <Animated.View key={i} style={{
          width: 10, height: 10, marginBottom: 2, backgroundColor: s['accent-her'],
          opacity: loop.interpolate({ inputRange: [0, 0.2 * i + 0.1, 0.2 * i + 0.2, 0.9, 1], outputRange: [0.15, 0.15, 1, 1, 0.15] }),
        }} />
      ))}
    </View>
  );
}

export function ActivityRow() {
  const { conversation, herName } = useShell();
  const activity = useActivity(conversation);
  const doing = useDoing(conversation);
  const t = useT();
  if (activity === 'none') return null;
  if (activity === 'reconnecting') return <View role="status" style={{ alignSelf: 'flex-start' }}><Text role="caption" color="muted">{t('shell.reconnecting')}</Text></View>;
  if (activity === 'typing') {
    return <View role="status" aria-label={t('shell.typing', { name: herName })} style={{ alignSelf: 'flex-start' }}><Bubble><Dots /></Bubble></View>;
  }
  return (
    <View role="status" testID="her-at-work" aria-label={doing ? `${t('shell.working', { name: herName })}: ${doing}` : t('shell.working', { name: herName })}
      style={{ alignSelf: 'flex-start', maxWidth: '85%', flexDirection: 'row', alignItems: 'center', gap: space.s }}>
      <Building />
      {doing ? <View style={{ flexShrink: 1 }}><Text role="caption" color="muted">{doing}</Text></View> : null}
    </View>
  );
}

const GAP_MS = 30 * 60_000;

/** The time over a message that comes a while after the one before. */
export function TimeLine({ at, before }: { at: Date; before?: Date }) {
  const format = useFormat();
  const newDay = !before || before.toDateString() !== at.toDateString();
  if (!newDay && at.getTime() - before.getTime() < GAP_MS) return null;
  const time = format.formatDate(at, 'time');
  return <Text role="caption" color="muted" align="center">{at.toDateString() === appClock.date().toDateString() ? time : `${format.formatDate(at, 'day')} ${time}`}</Text>;
}
