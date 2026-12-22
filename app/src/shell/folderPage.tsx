/** The shared-folder check on a phone, in debug mode (docs/in_process/plan_obsidian.md §9, O1). */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import { sharedFolder as folder, type FolderState } from '../agent/vault/sharedFolder';
import { Button, Card, Input, Text } from '../design/components';
import { useT } from '../i18n';
import { pickFolder } from './archiveFile';
import { useDebugMode } from './debugMode';
import { checkReading, checkWriting, clear, fill, reasonOf, TEST_FOLDER } from './folderCheck';
import { shareText } from './shareText';
import { useShell } from './ShellProvider';

/** Kept so that the grant can be checked after a restart. */
const KEY = 'berrycubby.folderCheck';
const MANY = 2_000;

/** `own`: holds words from the user's notes, so it is shown and never shared. */
type Line = { text: string; own?: boolean };

export function FolderPage() {
  const t = useT();
  const { herName } = useShell();
  const on = useDebugMode();
  const [tree, setTree] = useState<string | null>(null);
  const [state, setState] = useState<FolderState | null>(null);
  const [word, setWord] = useState('计划');
  const [busy, setBusy] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);

  useEffect(() => {
    if (!folder) return;
    let mounted = true;
    void AsyncStorage.getItem(KEY).catch(() => null).then(async (kept) => {
      const found = kept && (await folder!.state(kept).catch(() => null));
      if (!mounted || !found) return;
      setTree(kept);
      setState(found);
    });
    return () => { mounted = false; };
  }, []);

  if (!on) return <Text>{t('shell.memory_locked')}</Text>;
  if (!folder) return <Text>{t('shell.folder_missing')}</Text>;

  const native = folder;
  const yes = (v: boolean) => t(v ? 'shell.folder_yes' : 'shell.folder_no');
  const say = (...more: (string | Line)[]) => setLines((l) => [...l, ...more.map((m) => (typeof m === 'string' ? { text: m } : m))]);
  const run = (work: () => Promise<void>) => async () => {
    setBusy('');
    try {
      await work();
    } catch (e) {
      say(t('shell.folder_failed', { reason: reasonOf(e) }));
      if (e instanceof Error) say({ text: e.message, own: true });
    }
    setBusy(null);
  };

  const pick = run(async () => {
    const uri = (await pickFolder())?.uri;
    if (!uri) return;
    const next = await native.state(uri);
    const before = tree && (await native.state(tree));
    if (before && before.identity !== next.identity) {
      // One folder at a time: the earlier grant goes back while its address is still known.
      try {
        await native.release(tree);
      } catch (e) {
        await native.release(uri).catch(() => undefined);
        throw e;
      }
      setLines([]);
    }
    await AsyncStorage.setItem(KEY, uri);
    setTree(uri);
    setState(next);
  });
  const read = run(async () => {
    const r = await checkReading(native, tree!, word);
    say(
      t('shell.folder_r_list', { folders: r.folders, notes: r.notes, ms: r.listMs }),
      t('shell.folder_r_read', { count: r.count, ms: r.readMs, bad: r.bad }),
      ...r.searches.map(({ hits: _, timeUp, ...counts }, i) => t('shell.folder_r_search', { ...counts, nth: i + 1, complete: yes(!timeUp) })),
      ...(r.best ? [{ text: t('shell.folder_r_hit', r.best), own: true }] : []),
    );
  });
  const write = run(async () => {
    for (const s of await checkWriting(native, tree!)) {
      say(t('shell.folder_r_step', { step: t(`shell.folder_s_${s.step}`), ok: s.wrong === null ? t('shell.folder_ok') : t('shell.folder_bad', { reason: s.wrong }) }));
    }
  });
  const many = run(async () => {
    const ms = await fill(native, tree!, MANY, (done) => setBusy(`${done} / ${MANY}`));
    say(t('shell.folder_r_fill', { count: MANY, ms }));
  });
  const none = run(async () => {
    const r = await clear(native, tree!, (done) => setBusy(`${done}`));
    say(!r ? t('shell.folder_r_nothing') : t('shell.folder_r_clear', { count: r.deleted, ms: r.ms }));
    if (r?.kept) say(t('shell.folder_r_kept', { count: r.kept, folder: TEST_FOLDER }));
  });
  const release = run(async () => {
    await native.release(tree!);
    const left = await native.state(tree!);
    setState(left);
    say(t('shell.folder_r_release', { read: yes(left.read), write: yes(left.write) }));
  });
  const share = run(async () => void (await shareText(lines.filter((l) => !l.own).map((l) => l.text).join('\n'))));

  const idle = busy === null;
  const readable = idle && !!state?.read;
  const writable = readable && !!state?.write;
  return (
    <>
      <Text role="caption" color="muted">{t('shell.folder_note', { name: herName })}</Text>
      <Card padding="m" gap="s">
        {state ? <Text>{t('shell.folder_state', { folder: state.name ?? t('shell.folder_gone'), read: yes(state.read), write: yes(state.write) })}</Text> : null}
        <Button disabled={!idle} onPress={() => void pick()}>{t('shell.folder_pick')}</Button>
        {state?.read ? <Button tone="ghost" disabled={!idle} onPress={() => void release()}>{t('shell.folder_release')}</Button> : null}
      </Card>
      {state ? (
        <>
          <Card padding="m" gap="s">
            <Input label={t('shell.folder_word')} value={word} onChangeText={setWord} />
            <Button tone="soft" disabled={!readable || !word.trim()} onPress={() => void read()}>{t('shell.folder_read')}</Button>
          </Card>
          <Card padding="m" gap="s">
            <Text role="caption" color="muted">{t('shell.folder_write_note')}</Text>
            <Button tone="soft" disabled={!writable} onPress={() => void write()}>{t('shell.folder_write')}</Button>
          </Card>
          <Card padding="m" gap="s">
            <Text role="caption" color="muted">{t('shell.folder_fill_note', { folder: TEST_FOLDER })}</Text>
            <Button tone="soft" disabled={!writable} onPress={() => void many()}>{t('shell.folder_fill')}</Button>
            <Button tone="ghost" disabled={!writable} onPress={() => void none()}>{t('shell.folder_clear')}</Button>
          </Card>
        </>
      ) : null}
      {busy !== null || lines.length ? (
        <Card padding="m" gap="s">
          {lines.map((line, i) => <Text key={i} color={line.own ? 'muted' : undefined}>{line.text}</Text>)}
          {lines.some((l) => l.own) ? <Text role="caption" color="muted">{t('shell.folder_own_note')}</Text> : null}
          {busy !== null ? <Text color="muted">{t('shell.folder_busy', { done: busy })}</Text> : null}
          {lines.length ? <Button tone="ghost" disabled={!idle} onPress={() => void share()}>{t('shell.folder_copy')}</Button> : null}
        </Card>
      ) : null}
    </>
  );
}
