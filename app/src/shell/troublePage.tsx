/** How the app ran before, and what to take out of it, in debug mode (design_agent §4.9). */
import { useEffect, useState } from 'react';

import { Button, Card, Text } from '../design/components';
import { useFormat, useT } from '../i18n';
import type { Exit } from '../world/frameTimes';
import { saveArchive } from './archiveFile';
import { earlierRuns, endingOf, exits, type Run } from './blackBox';
import { useDebugMode } from './debugMode';
import { reportLines } from './feelPage';
import { reportText, roomsCode } from './report';
import { shareText } from './shareText';
import { useShell } from './ShellProvider';
import { lastResult } from './speedRun';

const LAST_STEPS = 6, EXITS = 5;
const TEXT = 'text/plain';

export function TroublePage() {
  const t = useT();
  const { formatDate } = useFormat();
  const { herName, problems } = useShell();
  const debug = useDebugMode();
  const [last, setLast] = useState<Run | null>(null);
  const [ends, setEnds] = useState<Exit[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let mounted = true;
    void earlierRuns().then((runs) => { if (mounted) setLast(runs[0] ?? null); });
    void exits().then((list) => { if (mounted) setEnds(list.slice(0, EXITS)); });
    return () => { mounted = false; };
  }, []);
  if (!debug) return <Text>{t('shell.memory_locked')}</Text>;

  const act = (work: () => Promise<string | null>) => async () => {
    setBusy(true);
    setNote(null);
    try {
      setNote(await work());
    } catch (e) {
      setNote(t('shell.trouble_failed', { reason: e instanceof Error ? e.message : String(e) }));
    }
    setBusy(false);
  };
  const report = () => {
    const result = lastResult();
    return reportText({ problems, speed: result ? reportLines(t, result) : [] });
  };
  const save = (name: string, text: () => Promise<string>) => act(async () => {
    const file = `berrycubby-${name}-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')}.txt`;
    return (await saveArchive(file, await text(), TEXT)) ? t('shell.trouble_saved', { file }) : null;
  });
  const share = (text: () => Promise<string>) => act(async () => ((await shareText(await text())) ? t('shell.trouble_copied') : null));
  const code = async () => {
    const { count, text } = roomsCode();
    if (!count) throw new Error(t('shell.trouble_code_none'));
    return text;
  };
  const when = (at: Date) => `${formatDate(at, 'day')} ${formatDate(at, 'time')}`;
  const how = last && endingOf(last), memory = last?.memory.map((m) => m.mb) ?? [];
  return (
    <>
      <Text role="caption" color="muted">{t('shell.trouble_note')}</Text>
      {note ? <Text>{note}</Text> : null}
      <Card padding="m" gap="s">
        <Text role="label">{t('shell.trouble_last')}</Text>
        {last ? (
          <>
            <Text role="caption" color="muted">{when(new Date(last.last))}</Text>
            <Text>{how === 'error' ? t('shell.trouble_error', { message: last.faults.findLast((f) => f.fatal)!.message }) : t(how === 'gone' ? 'shell.trouble_gone' : 'shell.trouble_left')}</Text>
            {memory.length ? <Text>{t('shell.trouble_memory', { first: memory[0], last: memory.at(-1)!, most: Math.max(...memory) })}</Text> : null}
            {last.steps.length ? <Text role="caption">{t('shell.trouble_steps', { steps: last.steps.slice(-LAST_STEPS).map((s) => s.what).join(' → ') })}</Text> : null}
          </>
        ) : <Text>{t('shell.trouble_none')}</Text>}
      </Card>
      <Card padding="m" gap="s">
        <Text role="label">{t('shell.trouble_system')}</Text>
        {ends.length ? ends.map((e, i) => <Text key={i} role="caption">{`${when(new Date(e.at))} · ${e.reason}${e.why ? ` (${e.why})` : ''} · ${Math.round(e.mb)} MB`}</Text>)
          : <Text role="caption" color="muted">{t('shell.trouble_system_none')}</Text>}
      </Card>
      <Card padding="m" gap="s">
        <Text role="label">{t('shell.trouble_all')}</Text>
        <Text role="caption" color="muted">{t('shell.trouble_all_note', { name: herName })}</Text>
        <Button disabled={busy} onPress={() => void save('report', report)()}>{t('shell.trouble_save')}</Button>
        <Button tone="ghost" disabled={busy} onPress={() => void share(report)()}>{t('shell.trouble_share')}</Button>
      </Card>
      <Card padding="m" gap="s">
        <Text role="label">{t('shell.trouble_code')}</Text>
        <Text role="caption" color="muted">{t('shell.trouble_code_note', { name: herName })}</Text>
        <Button tone="soft" disabled={busy} onPress={() => void save('rooms', code)()}>{t('shell.trouble_code_save')}</Button>
        <Button tone="ghost" disabled={busy} onPress={() => void share(code)()}>{t('shell.trouble_code_share')}</Button>
      </Card>
    </>
  );
}
