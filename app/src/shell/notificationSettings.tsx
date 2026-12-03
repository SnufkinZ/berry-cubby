/** The user's rules for her notifications, and her wake limits (design_notifications §3). */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, View } from 'react-native';

import { allowNotifications, notifications } from '../agent/wakes/wakeNotifications';
import { Button, Card, Input, Switch, Text } from '../design/components';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import type { Permission } from '../notifications/notifications';
import { parseTime, type QuietTime } from '../notifications/rules';
import { loadNotificationSettings, MAX, notificationSettings, setNotificationSettings, subscribeNotificationSettings } from '../notifications/settings';
import { useShell } from './ShellProvider';

export function NotificationSettingsCard() {
  const t = useT();
  const name = useShell().herName;
  const settings = useSyncExternalStore(subscribeNotificationSettings, notificationSettings, notificationSettings);
  const [permission, setPermission] = useState<Permission | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let mounted = true;
    void loadNotificationSettings().then(() => mounted && setReady(true));
    const read = () => void notifications.permission().then((p) => mounted && setPermission(p));
    read();
    // The user may have been in the phone's settings.
    const sub = AppState.addEventListener('change', (state) => state === 'active' && read());
    return () => {
      mounted = false;
      sub.remove();
    };
  }, [settings.on]);
  const toggle = async (on: boolean) => {
    if (!on) return setNotificationSettings({ on: false });
    setPermission((await allowNotifications(true)) === 'allowed' ? 'granted' : 'denied');
  };
  if (!ready || permission === null) return null;
  return (
    <>
      <Card padding="m" gap="s">
        <Text role="label">{t('shell.notify_title')}</Text>
        {permission === 'unsupported' ? <Text role="caption" color="muted">{t('shell.notify_unsupported')}</Text> : (
          <>
            <Switch label={t('shell.notify_from', { name })} on={settings.on && permission === 'granted'} onChange={(on) => void toggle(on)} />
            <Text role="caption" color="muted">{t(permission === 'denied' ? 'shell.notify_blocked' : 'shell.notify_note')}</Text>
            <QuietTimes list={settings.quiet} />
            <NumberRule field="perDay" label={t('shell.notify_per_day')} optional />
            <NumberRule field="gapMinutes" label={t('shell.notify_gap')} optional />
          </>
        )}
      </Card>
      <Card padding="m" gap="s">
        <Text role="label">{t('shell.wake_title', { name })}</Text>
        <NumberRule field="wakesPerDay" label={t('shell.wake_per_day')} />
        <NumberRule field="wakeGapMinutes" label={t('shell.wake_gap')} />
        <Text role="caption" color="muted">{t('shell.wake_note')}</Text>
      </Card>
    </>
  );
}

function QuietTimes({ list }: { list: QuietTime[] }) {
  const t = useT();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState(false);
  const add = () => {
    const a = parseTime(from), b = parseTime(to);
    setError(!a || !b || a === b);
    if (!a || !b || a === b) return;
    setFrom('');
    setTo('');
    void setNotificationSettings({ quiet: [...list, { from: a, to: b }] });
  };
  return (
    <View style={{ gap: space.s }}>
      <Text role="label">{t('shell.notify_quiet')}</Text>
      <Text role="caption" color="muted">{t('shell.notify_quiet_note')}</Text>
      {list.map((q, i) => (
        <View key={`${q.from}-${q.to}-${i}`} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.s }}>
          <Text role="body">{`${q.from} – ${q.to}`}</Text>
          <Button size="small" tone="ghost" onPress={() => void setNotificationSettings({ quiet: list.filter((_, n) => n !== i) })}>{t('shell.notify_remove')}</Button>
        </View>
      ))}
      <View style={{ flexDirection: 'row', gap: space.s }}>
        <View style={{ flex: 1 }}><Input label={t('shell.notify_from_time')} placeholder="22:00" value={from} onChangeText={setFrom} onSubmit={add} /></View>
        <View style={{ flex: 1 }}><Input label={t('shell.notify_to_time')} placeholder="08:00" value={to} onChangeText={setTo} onSubmit={add} /></View>
      </View>
      {error ? <Text role="caption" color="danger">{t('shell.notify_time_error')}</Text> : null}
      <Button size="small" tone="soft" onPress={add}>{t('shell.notify_add')}</Button>
    </View>
  );
}

/** Saved a moment after the last key, so that typing 15 does not set 1 first. */
const SETTLE_MS = 800;

/** Saved also when the page closes meanwhile. */
function NumberRule({ field, label, optional = false }: { field: keyof typeof MAX; label: string; optional?: boolean }) {
  const t = useT();
  const saved = notificationSettings()[field];
  const [text, setText] = useState(saved === null ? '' : String(saved));
  const valid = (v: string) => (v.trim() === '' ? optional : /^\d+$/.test(v.trim()) && Number(v) <= MAX[field]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const type = (v: string) => {
    setText(v);
    clearTimeout(timer.current);
    if (valid(v)) timer.current = setTimeout(() => void setNotificationSettings({ [field]: v.trim() === '' ? null : Number(v) }), SETTLE_MS);
  };
  return (
    <Input
      label={label}
      kind="number"
      placeholder={optional ? t('shell.notify_no_limit') : undefined}
      error={valid(text) ? undefined : t('shell.notify_number_error', { max: MAX[field] })}
      value={text}
      onChangeText={type}
    />
  );
}
