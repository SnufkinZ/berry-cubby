/** Debug mode's switch, and the page that shows what she remembers (design_agent §4.9). Read only. */
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { consolidateNow, loadMemory } from '../agent/appMind';
import type { MemoryFact, MemorySnapshot } from '../agent/memory/snapshot';
import { sharedFolder } from '../agent/vault/sharedFolder';
import { Button, Card, Input, Text } from '../design/components';
import { space } from '../design/tokens';
import { useFormat, useT } from '../i18n';
import { turnOffDebug, turnOnDebug, useDebugMode } from './debugMode';
import { useShell } from './ShellProvider';

export function DebugSettingsCard() {
  const t = useT();
  const { herName } = useShell();
  const router = useRouter();
  const on = useDebugMode();
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState('');
  const [wrong, setWrong] = useState(false);
  const enter = async () => {
    const ok = await turnOnDebug(code);
    setWrong(!ok);
    setCode('');
    if (ok) setAsking(false);
  };
  return (
    <Card padding="m" gap="s">
      <Text role="label">{t('shell.debug_title')}</Text>
      <Text role="caption" color="muted">{t('shell.debug_note', { name: herName })}</Text>
      {on ? (
        <>
          <Button tone="soft" onPress={() => router.push('/memory')}>{t('shell.memory_title', { name: herName })}</Button>
          <Button tone="soft" onPress={() => router.push('/prompts')}>{t('shell.prompts_title', { name: herName })}</Button>
          <Button tone="soft" onPress={() => router.push('/feel')}>{t('shell.feel_title')}</Button>
          <Button tone="soft" onPress={() => router.push('/trouble')}>{t('shell.trouble_title')}</Button>
          {sharedFolder ? <Button tone="soft" onPress={() => router.push('/folder')}>{t('shell.folder_title')}</Button> : null}
          <Button tone="ghost" onPress={() => void turnOffDebug()}>{t('shell.debug_off')}</Button>
        </>
      ) : asking ? (
        <>
          <Input kind="secret" label={t('shell.debug_code')} value={code} error={wrong ? t('shell.debug_wrong') : undefined}
            onChangeText={(text) => { setCode(text); setWrong(false); }} onSubmit={() => void enter()} />
          <Button tone="soft" disabled={!code.trim()} onPress={() => void enter()}>{t('shell.debug_on')}</Button>
        </>
      ) : <Button tone="soft" onPress={() => setAsking(true)}>{t('shell.debug_on')}</Button>}
    </Card>
  );
}

const TABS = ['summary', 'facts', 'notes', 'sessions', 'diary'] as const;
const PAGE = 30;

export function MemoryPage() {
  const t = useT();
  const { herName } = useShell();
  const format = useFormat();
  const on = useDebugMode();
  const [data, setData] = useState<MemorySnapshot | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>('summary');
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const refresh = useCallback(() => loadMemory().then(setData).catch(() => setNote(t('shell.memory_unreadable'))), [t]);
  useEffect(() => { if (on) void refresh(); }, [on, refresh]);
  if (!on) return <Text>{t('shell.memory_locked')}</Text>;
  const when = (iso: string) => `${format.formatDate(new Date(iso), 'day')} ${format.formatDate(new Date(iso), 'time')}`;
  const consolidate = async () => {
    setBusy(true);
    setNote(null);
    if (!(await consolidateNow().catch(() => false))) setNote(t('shell.memory_no_key'));
    await refresh();
    setBusy(false);
  };
  if (!data) return note ? <Text>{note}</Text> : null;
  const { status } = data;
  const files = tab === 'notes' ? data.notes : tab === 'diary' ? data.diary.map((d) => ({ path: d.day, text: d.text })) : [];
  const total = tab === 'facts' ? data.facts.length : tab === 'sessions' ? data.sessions.length : tab === 'summary' ? (data.summary ? 1 : 0) : files.length;
  return (
    <>
      <Card padding="m" gap="s">
        <Text role="caption">{status.doneAt ? t('shell.memory_done', { time: when(status.doneAt) }) : t('shell.memory_never')}</Text>
        <Text role="caption">{t('shell.memory_waiting', { count: data.waiting })}</Text>
        {status.failedAt ? <Text role="caption" color="danger">{t('shell.memory_failed', { time: when(status.failedAt), error: status.error ?? '' })}</Text> : null}
        <Text role="caption" color="muted">{t('shell.memory_when')}</Text>
        <Button tone="soft" disabled={busy} onPress={() => void consolidate()}>{t(busy ? 'shell.memory_busy' : 'shell.memory_now')}</Button>
        {note ? <Text role="caption" color="danger">{note}</Text> : null}
      </Card>
      <View role="radiogroup" aria-label={t('shell.memory_title', { name: herName })} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
        {TABS.map((id) => (
          <Button key={id} size="small" tone={id === tab ? 'primary' : 'soft'} checked={id === tab} onPress={() => { setTab(id); setShown(PAGE); }}>
            {t(`shell.memory_tab_${id}`)}
          </Button>
        ))}
      </View>
      <Text role="caption" color="muted">{t(`shell.memory_about_${tab}`, { name: herName })}</Text>
      {!total ? <Text color="muted">{t('shell.memory_none')}</Text> : null}
      {tab === 'summary' && data.summary ? (
        <>
          <Card padding="m"><Text>{data.summary}</Text></Card>
          {data.olderSummaries.map((text, i) => <Fold key={i} title={t('shell.memory_older', { number: i + 1 })} text={text} />)}
        </>
      ) : null}
      {tab === 'facts' ? data.facts.slice(0, shown).map((fact, i) => <Fact key={i} fact={fact} when={when} />) : null}
      {tab === 'sessions' ? data.sessions.slice(0, shown).map((s) => (
        <Fold key={s.session} title={firstLine(s.text)} note={t('shell.memory_uses', { count: s.uses })} text={s.text} />
      )) : null}
      {files.slice(0, shown).map((f) => <Fold key={f.path} title={f.path.replace(/^\w+\/|\.md$/g, '')} text={f.text} open={tab === 'notes'} />)}
      {total > shown ? <Button tone="ghost" onPress={() => setShown(shown + PAGE)}>{t('shell.memory_more')}</Button> : null}
    </>
  );
}

function Fold({ title, note, text, open: first = false }: { title: string; note?: string; text: string; open?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(first);
  return (
    <Card padding="m" gap="s">
      <Text role="label">{title}</Text>
      {note ? <Text role="caption" color="muted">{note}</Text> : null}
      {open ? <Text>{text}</Text> : null}
      <Button size="small" tone="ghost" onPress={() => setOpen(!open)}>{t(open ? 'shell.memory_close' : 'shell.memory_open')}</Button>
    </Card>
  );
}

function Fact({ fact, when }: { fact: MemoryFact; when: (iso: string) => string }) {
  const t = useT();
  const { herName } = useShell();
  const [open, setOpen] = useState(false);
  return (
    <Card padding="m" gap="s">
      <Text>{fact.text}</Text>
      {open ? fact.sources.map((s, i) => (
        <Text key={i} role="caption" color="muted">
          {s ? `${when(s.at)} · ${s.from === 'user' ? t('shell.memory_you') : herName}: ${s.text}` : t('shell.memory_source_gone')}
        </Text>
      )) : null}
      <Button size="small" tone="ghost" onPress={() => setOpen(!open)}>{t(open ? 'shell.memory_close' : 'shell.memory_sources')}</Button>
    </Card>
  );
}

const firstLine = (text: string) => text.split('\n')[0].replace(/^#+\s*/, '');
