/** The trash and the backups, for the user who wants to look (data layer §5.11). */
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import type { BackupInfo } from '../data/backups';
import type { Recovery } from '../data/deviceDatabase';
import { backups, deviceStore, recovery } from '../data/sqlite';
import type { StoredRecord } from '../data/store';
import { Button, Card, Text } from '../design/components';
import { space } from '../design/tokens';
import { useFormat, useT } from '../i18n';
import { ArchiveSection } from './archive';

const SHOWN = 20;

export function DataSettingsCard() {
  const t = useT();
  const format = useFormat();
  const [open, setOpen] = useState<'trash' | 'backups' | null>(null);
  const [trash, setTrash] = useState<{ total: number; items: StoredRecord[] }>({ total: 0, items: [] });
  const [list, setList] = useState<BackupInfo[]>([]);
  /** The one tap that waits for a second one. */
  const [asking, setAsking] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    await deviceStore.prepare?.();
    const found = await backups.list();
    setTrash(deviceStore.trash(SHOWN));
    setList(found);
  }, []);
  useEffect(() => {
    const load = () => void refresh().catch(() => setNote(t('shell.data_unavailable')));
    load();
    deviceStore.listeners.add(load);
    return () => void deviceStore.listeners.delete(load);
  }, [refresh, t]);
  const act = async (work: () => Promise<string>) => {
    setAsking(null);
    setBusy(true);
    setNote(null);
    try {
      setNote(await work());
      await refresh();
    } catch {
      setNote(t('shell.data_unavailable'));
    } finally {
      setBusy(false);
    }
  };
  const when = (iso: string) => `${format.formatDate(new Date(iso), 'day')} ${format.formatDate(new Date(iso), 'time')}`;
  const title = (r: StoredRecord) => String(r.fields.title ?? r.fields.body ?? '').slice(0, 60);
  const row = { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.s } as const;

  return (
    <Card padding="m" gap="s">
      <Text role="label">{t('shell.data_title')}</Text>
      <Text role="caption" color="muted">{t('shell.data_note')}</Text>
      <Button onPress={() => setOpen(open === 'trash' ? null : 'trash')}>{t('shell.data_trash', { count: trash.total })}</Button>
      {open === 'trash' ? (
        <>
          {trash.items.map((r) => (
            <View key={r.id} style={row}>
              <View style={{ flex: 1 }}><Text role="body">{title(r)}</Text></View>
              <Button size="small" tone="ghost" disabled={busy} onPress={() => void act(async () => {
                deviceStore.putBack({ id: r.id }, 'user');
                return t('shell.data_restored', { count: 1 });
              })}>{t('shell.data_put_back')}</Button>
            </View>
          ))}
          {trash.total > trash.items.length ? <Text role="caption" color="muted">{t('shell.data_first', { count: trash.items.length })}</Text> : null}
          {!trash.total ? null : asking === 'empty' ? (
            <>
              <Text role="caption" color="danger">{t('shell.data_empty_ask')}</Text>
              <View style={row}>
                <Button size="small" disabled={busy} onPress={() => void act(async () => {
                  deviceStore.emptyTrash();
                  return t('shell.data_emptied');
                })}>{t('shell.data_empty_yes')}</Button>
                <Button size="small" tone="ghost" onPress={() => setAsking(null)}>{t('shell.data_cancel')}</Button>
              </View>
            </>
          ) : <Button size="small" tone="ghost" onPress={() => setAsking('empty')}>{t('shell.data_empty')}</Button>}
        </>
      ) : null}
      <Button onPress={() => setOpen(open === 'backups' ? null : 'backups')}>{t('shell.data_backups', { count: list.length })}</Button>
      {open === 'backups' ? list.map((b) => (
        <View key={b.id} style={{ gap: space.s }}>
          <View style={row}>
            <View style={{ flex: 1 }}><Text role="body">{when(b.time)}</Text></View>
            {asking === b.id ? null : <Button size="small" tone="ghost" disabled={busy} onPress={() => setAsking(b.id)}>{t('shell.data_restore')}</Button>}
          </View>
          {asking === b.id ? (
            <>
              <Text role="caption">{t('shell.data_restore_ask')}</Text>
              <View style={row}>
                <Button size="small" disabled={busy} onPress={() => void act(async () => {
                  const r = await backups.restore({ backup: b.id, actor: 'user' });
                  return r.ok ? t('shell.data_restored', { count: r.restored }) : t('shell.data_restore_failed');
                })}>{t('shell.data_restore')}</Button>
                <Button size="small" tone="ghost" onPress={() => setAsking(null)}>{t('shell.data_cancel')}</Button>
              </View>
            </>
          ) : null}
        </View>
      )) : null}
      {note ? <Text role="caption">{note}</Text> : null}
      <ArchiveSection />
    </Card>
  );
}

/** Shown over the app once it had to open a backup. */
export function RecoveryNotice() {
  const t = useT();
  const format = useFormat();
  const [found, setFound] = useState<Recovery | null>(null);
  useEffect(() => {
    let mounted = true;
    Promise.resolve(deviceStore.prepare?.()).then(() => recovery.get()).then((r) => mounted && setFound(r), () => {});
    return () => {
      mounted = false;
    };
  }, []);
  if (!found) return null;
  const at = found.backup ? new Date(found.backup) : null;
  return (
    <View style={{ position: 'absolute', top: space.xl, start: space.m, end: space.m, zIndex: 100 }}>
      <Card padding="m" gap="s">
        <Text role="label">{t('shell.data_recovered_title')}</Text>
        <Text role="body">{t('shell.data_recovered', { time: at ? `${format.formatDate(at, 'day')} ${format.formatDate(at, 'time')}` : '' })}</Text>
        <Button size="small" onPress={() => {
          setFound(null);
          void recovery.dismiss();
        }}>{t('shell.data_ok')}</Button>
      </Card>
    </View>
  );
}
