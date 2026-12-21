/** Saving everything to one file and bringing it back (docs/design_data_layer.md §5.12). */
import { reloadAppAsync } from 'expo';
import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { files, turnsDone } from '../agent/appMind';
import { withoutDeleted } from '../agent/log/sessionLog';
import { holdAddresses } from '../agent/profiles';
import { ArchiveError, Archiver, travels, type Kept } from '../data/archive';
import { archive as databaseArchive } from '../data/sqlite';
import { Button, Card, Text } from '../design/components';
import { space } from '../design/tokens';
import { useFormat, useT } from '../i18n';
import { DEMO } from '../profile/profile';
import AsyncStorage from '../profile/storage';
import { appClock } from '../time/appClock';
import { openArchive, saveArchive } from './archiveFile';

const HERS = 'agent';

const kept = {
  async read(): Promise<Kept> {
    const out: Kept = { files: {}, settings: {} };
    for (const path of await files.list(HERS)) out.files[path] = (await files.read(path)) ?? '';
    for (const key of (await AsyncStorage.getAllKeys()).filter(travels)) out.settings[key] = (await AsyncStorage.getItem(key)) ?? '';
    return out;
  },
  async replace(next: Kept) {
    // Keys stay on the device, so an address from a file must not get one unasked.
    await holdAddresses();
    for (const path of await files.list(HERS)) if (!Object.hasOwn(next.files, path)) await files.remove(path);
    for (const [path, text] of Object.entries(next.files)) await files.write(path, text);
    for (const key of (await AsyncStorage.getAllKeys()).filter(travels)) if (!Object.hasOwn(next.settings, key)) await AsyncStorage.removeItem(key);
    for (const [key, value] of Object.entries(next.settings)) await AsyncStorage.setItem(key, value);
  },
};
const archiver = new Archiver({ ...databaseArchive, kept, outgoing: withoutDeleted, now: () => new Date() });

/** Puts a staged restore in place before the app under it reads anything. */
export function RestoreGate({ children }: { children: ReactNode }) {
  const t = useT();
  const [ready, setReady] = useState(DEMO);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (DEMO) return;
    let mounted = true;
    void archiver.apply().catch(() => 'none' as const).then(async (outcome) => {
      if (outcome === 'stuck') {
        if (mounted) setStuck(true);
        return;
      }
      // Settings read so far are the old ones, so the app starts once more.
      if (outcome !== 'none') await reloadAppAsync().catch(() => undefined);
      if (mounted) setReady(true);
    });
    return () => { mounted = false; };
  }, []);
  if (stuck) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: space.l, gap: space.m }}>
        <Text>{t('shell.archive_stuck')}</Text>
        <Button onPress={() => void reloadAppAsync()}>{t('shell.archive_stuck_retry')}</Button>
      </View>
    );
  }
  return ready ? children : null;
}

type Found = { text: string; createdAt: string; chats: number };

/** In the Data card. */
export function ArchiveSection() {
  const t = useT();
  const format = useFormat();
  const [found, setFound] = useState<Found | null>(null);
  const [before, setBefore] = useState(false);
  const [askingBack, setAskingBack] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (DEMO) return;
    let mounted = true;
    archiver.hasBefore().then((has) => mounted && setBefore(has), () => {});
    return () => { mounted = false; };
  }, []);
  if (DEMO) return null;
  const act = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setNote(null);
    try {
      setNote(await work());
    } catch (e) {
      setNote(t(e instanceof ArchiveError ? `shell.archive_${e.problem === 'not-ours' ? 'not_ours' : e.problem}` : 'shell.archive_failed'));
    } finally {
      setBusy(false);
    }
  };
  const save = () => act(async () => {
    await turnsDone();
    const at = appClock.date();
    const two = (n: number) => String(n).padStart(2, '0');
    const name = `berrycubby-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}.json`;
    return (await saveArchive(name, await archiver.export())) ? t('shell.archive_saved', { file: name }) : null;
  });
  const choose = () => act(async () => {
    const text = await openArchive();
    if (text === null) return null;
    const { createdAt, files: hers } = await archiver.inspect(text);
    setFound({ text, createdAt, chats: Object.keys(hers).filter((p) => /^agent\/[^/]+\/sessions\//.test(p)).length });
    return null;
  });
  const restart = (stage: () => Promise<void>) => act(async () => {
    await turnsDone();
    await stage();
    await reloadAppAsync();
    return null;
  });
  const when = (iso: string) => `${format.formatDate(new Date(iso), 'day')} ${format.formatDate(new Date(iso), 'time')}`;
  const row = { flexDirection: 'row', flexWrap: 'wrap', gap: space.s } as const;
  return (
    <View style={{ gap: space.s }}>
      <Text role="label">{t('shell.archive_title')}</Text>
      <Text role="caption" color="muted">{t('shell.archive_note')}</Text>
      {found ? (
        <>
          <Text role="caption">{t('shell.archive_found', { time: when(found.createdAt), count: found.chats })}</Text>
          <Text role="caption" color="danger">{t('shell.archive_ask')}</Text>
          <View style={row}>
            <Button size="small" disabled={busy} onPress={() => void restart(() => archiver.stage(found.text))}>{t('shell.archive_yes')}</Button>
            <Button size="small" tone="ghost" disabled={busy} onPress={() => setFound(null)}>{t('shell.data_cancel')}</Button>
          </View>
        </>
      ) : (
        <View style={row}>
          <Button tone="soft" disabled={busy} onPress={() => void save()}>{t('shell.archive_save')}</Button>
          <Button tone="soft" disabled={busy} onPress={() => void choose()}>{t('shell.archive_restore')}</Button>
        </View>
      )}
      {before && !found ? askingBack ? (
        <>
          <Text role="caption" color="danger">{t('shell.archive_back_ask')}</Text>
          <View style={row}>
            <Button size="small" disabled={busy} onPress={() => void restart(() => archiver.stageBack())}>{t('shell.archive_back_yes')}</Button>
            <Button size="small" tone="ghost" disabled={busy} onPress={() => setAskingBack(false)}>{t('shell.data_cancel')}</Button>
          </View>
        </>
      ) : <Button size="small" tone="ghost" disabled={busy} onPress={() => setAskingBack(true)}>{t('shell.archive_back')}</Button> : null}
      {busy ? <Text role="caption" color="muted">{t('shell.archive_busy')}</Text> : null}
      {note ? <Text role="caption">{note}</Text> : null}
    </View>
  );
}

/** Says once how a restore went. */
export function RestoreNotice() {
  const t = useT();
  const [result, setResult] = useState<'done' | 'failed' | null>(null);
  useEffect(() => {
    if (DEMO) return;
    let mounted = true;
    archiver.result().then((r) => mounted && setResult(r), () => {});
    return () => { mounted = false; };
  }, []);
  if (!result) return null;
  return (
    <View style={{ position: 'absolute', top: space.xl, start: space.m, end: space.m, zIndex: 100 }}>
      <Card padding="m" gap="s">
        <Text role="body">{t(`shell.archive_result_${result}`)}</Text>
        <Button size="small" onPress={() => {
          setResult(null);
          void archiver.dismiss();
        }}>{t('shell.data_ok')}</Button>
      </Card>
    </View>
  );
}
