/**
 * The demo's bar and its next line (design_agent §4.10): where the demo is,
 * the ways out, and the line the viewer sends with a tap.
 */
import { useEffect } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { currentCharacter } from '../agent/appMind';
import { Button, Text } from '../design/components';
import { useTheme } from '../design/theme';
import { radius, space } from '../design/tokens';
import { useT } from '../i18n';
import { DEMO } from '../profile/profile';
import { DOCK_GAP, DOCK_HEIGHT } from '../shell/chromeGeometry';
import { useTyping } from '../shell/conversation';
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

export function DemoBar() {
  const demo = useDemo();
  const t = useT();
  const s = useTheme().semantic;
  // Above the dock, so the top of her rooms stays clear for what she builds there.
  const bottom = useSafeAreaInsets().bottom + DOCK_GAP + DOCK_HEIGHT + space.s;
  const { herName } = useShell();
  if (!DEMO) return null;
  const ended = demo.phase === 'done' || demo.phase === 'off';
  const label = demo.recording ? t('demo.recording') : t('demo.label');
  const where = demo.phase === 'missing' ? t('demo.missing') : t('demo.progress', { line: Math.min(demo.line + (demo.phase === 'playing' || demo.phase === 'moving' || demo.phase === 'following' ? 1 : 0), demo.total), total: demo.total });
  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', bottom, start: 0, end: 0, alignItems: 'center', zIndex: 90 }}
    >
      {demo.note ? (
        <View
          role="status"
          style={{
            marginBottom: space.xs, maxWidth: 360, marginHorizontal: space.m, paddingHorizontal: space.m, paddingVertical: space.s,
            borderRadius: radius.m, backgroundColor: s['surface-raised'], borderWidth: 1, borderColor: s['control-border'],
          }}
        >
          <Text color="muted">{t(`demo.${demo.note}`, { name: herName })}</Text>
        </View>
      ) : null}
      <View
        role="toolbar"
        aria-label={label}
        style={{
          flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.m, paddingVertical: space.xs,
          borderRadius: radius.full, backgroundColor: s['surface-raised'], borderWidth: 1, borderColor: s['control-border'],
        }}
      >
        <Text role="label">{label}</Text>
        <Text color="muted">{where}</Text>
        {demo.recording && demo.phase === 'done' ? (
          <Button size="small" tone="primary" onPress={save}>{t('demo.save')}</Button>
        ) : null}
        <Button size="small" tone={ended ? 'soft' : 'ghost'} onPress={restartDemo}>{t('demo.restart')}</Button>
        {demo.recording ? null : (
          <Button size="small" tone={ended ? 'primary' : 'ghost'} onPress={useOwnKey}>{t('demo.own_key')}</Button>
        )}
      </View>
    </View>
  );
}

/** The next line of the script, above the input; a tap sends it. */
export function DemoLine({ onSend }: { onSend: (text: string) => void }) {
  const demo = useDemo();
  const t = useT();
  const s = useTheme().semantic;
  // Only once her last bubble has arrived, not when the model is done.
  const typing = useTyping(useShell().conversation);
  const line = DEMO && demo.phase === 'ready' && !typing ? nextLine() : undefined;
  // A follow-up of the line goes by itself, a moment after her last bubble.
  const follow = DEMO && demo.phase === 'following' && !typing;
  useEffect(() => {
    if (!follow) return;
    const timer = setTimeout(() => sendFollowUp(onSend), 900);
    return () => clearTimeout(timer);
  }, [follow, onSend]);
  if (!line) return null;
  return (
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
  );
}
