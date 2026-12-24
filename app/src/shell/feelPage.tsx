/** The speed test, in debug mode (docs/in_process/plan_feel.md §0, docs/ui/design_world_engine.md §7.1). */
import { Platform } from 'react-native';

import { Button, Card, Text } from '../design/components';
import { useT } from '../i18n';
import { COUNTS, STAGES, useSpeedOn, WAITS, type Spread, type SpeedReport } from '../render/speed';
import { openedWell, smooth, verdicts, type Answered, type Opened, type Swiped, type Verdict } from '../world/check';
import { useDebugMode } from './debugMode';
import { shareText } from './shareText';
import { useShell } from './ShellProvider';
import { SurfaceTrial } from './SurfaceTrialLoader';
import { startStandard, startUse, stopUse, useSpeedResult, type SpeedResult, type Standard } from './speedRun';
import { uiFrames } from './SpeedWatch';

const round = (ms: number) => (ms < 10 ? Math.round(ms * 10) / 10 : Math.round(ms));

function deviceName(): string {
  // The web has none.
  const c = (Platform.constants ?? {}) as { Brand?: string; Model?: string };
  return [c.Brand, c.Model, `${Platform.OS} ${Platform.Version ?? ''}`].filter(Boolean).join(' ').trim();
}

type T = ReturnType<typeof useT>;

const MARKS: Record<`${Verdict}`, string> = { true: '✓', false: '✗', null: '–' };

/** What waiting for a page took, and what the app was busy with. */
function pageLines(t: T, r: SpeedReport): string[] {
  const lines: string[] = [];
  /** Left out when there is nothing to say. */
  const line = (what: string, a: string | undefined) => { if (a !== undefined) lines.push(t('shell.feel_r_single', { what, a })); };
  const ms = (s: Spread | undefined) => (s?.count ? t('shell.feel_r_ms', { median: round(s.median), p95: round(s.p95) }) : undefined);
  for (const wait of WAITS) {
    const seen = r.waits[wait];
    if (!seen) continue;
    const name = t(`shell.feel_w_${wait}`);
    // A wait nobody saw the end of says so; it is not a zero.
    line(t('shell.feel_m_ready', { what: name }), ms(seen.ready) ?? t('shell.feel_r_none'));
    line(t('shell.feel_m_drawn', { what: name }), ms(seen.drawn));
    line(t('shell.feel_m_blank', { what: name }), ms(seen.blank));
    if (seen.missed.count) line(t('shell.feel_m_missed', { what: name }), t('shell.feel_r_missed', { count: seen.missed.count, max: round(seen.missed.max) }));
  }
  line(t('shell.feel_press_ms'), ms(r.pressMs));
  for (const count of COUNTS) line(t(`shell.feel_c_${count}`), r.pressMs.count ? String(r.pressCounts[count]) : undefined);
  for (const stage of STAGES) line(t(`shell.feel_s_${stage}`), ms(r.stages[stage]));
  for (const f of ['js', 'ui'] as const) line(t(`shell.feel_f_${f}`), r[f].count ? t('shell.feel_r_frames', { ...r[f], longest: round(r[f].longest) }) : undefined);
  return lines;
}

const answerLine = (t: T, what: string, a: Answered) =>
  t('shell.feel_t_answer', { what: t(`shell.feel_n_${what}` as 'shell.feel_n_press'), median: a.frames.median, p95: a.frames.p95, ms: round(a.ms.p95), done: a.done, wanted: a.wanted });

function standardLines(t: T, r: Standard, about: { device: string; build: string }): string[] {
  const { moving: m, start, memory, keyboard: k } = r;
  const flow = (ok: Verdict, what: string, { flow: f, blank, stop }: Swiped) => [`${MARKS[`${ok}`]} ${t('shell.feel_t_flow', {
    what: t(`shell.feel_n_${what}` as 'shell.feel_n_swipe'), fps: round(f.fps), rate: f.rate ? [...new Set([f.rate.low, f.rate.high].map(Math.round))].join('–') : '?',
    missed: f.missed, late: f.late, longest: round(f.longest), blank: round(blank) })}`,
    ...(stop.length ? [t('shell.feel_t_stop', { work: stop.slice(0, 4).map(({ name, ms }) => `${t(`shell.feel_l_${name}` as 'shell.feel_l_fill')} ${round(ms)} ms`).join(' · ') })] : [])];
  const answer = (ok: Verdict, what: string, a: Answered) => (a.wanted ? [`${MARKS[`${ok}`]} ${answerLine(t, what, a)}`] : []);
  const opened = (how: 'fresh' | 'kept', o: Opened | null) => (o ? [
    `${MARKS[`${openedWell(o)}`]} ${t(`shell.feel_t_open_${how}`, { wait: round(o.wait), places: o.places.map((p) => round(p.ms)).join(' / ') })}`,
    ...(o.lacking ? [`✗ ${t('shell.feel_t_lacking', { count: o.lacking })}`] : []),
    ...flow(smooth(o), `${how}_swipe`, o),
  ] : [`✗ ${t('shell.feel_t_failed')}`]);
  const lines = [t('shell.feel_t_title', { ...about, mode: t(r.saving ? 'shell.feel_t_saving' : 'shell.feel_t_normal'), rooms: r.rooms })];
  if (m) lines.push(t('shell.feel_t_legend', { best: Math.round(m.best) || '?' }));
  if (!m?.recorded) lines.push(t('shell.feel_t_unrecorded'));
  if (start) {
    lines.push(t('shell.feel_t_start', { since: round(start.sinceStart), wait: round(start.wait), kept: start.places.filter((p) => p.kept).length, rooms: r.rooms }));
    if (start.lacking) lines.push(`✗ ${t('shell.feel_t_lacking', { count: start.lacking })}`);
  }
  lines.push(...opened('fresh', r.fresh), ...opened('kept', r.kept));
  if (m) {
    const ok = verdicts(m), { prepared: p } = m;
    lines.push(...flow(ok.swipe, 'swipe', m.swipe), ...answer(ok.press, 'press', m.press), ...answer(ok.busyPress, 'busy_press', m.busyPress), ...answer(ok.move, 'move', m.move),
      `${MARKS[`${ok.landed}`]} ${t(m.landed ? 'shell.feel_t_landed' : 'shell.feel_t_lost')}`,
      ...flow(ok.preparedSwipe, 'prepared_swipe', p), ...answer(ok.preparedPress, 'prepared_press', p.press),
      t('shell.feel_t_work', { times: p.times, part: Math.round(100 * p.work) }));
  } else lines.push(`✗ ${t('shell.feel_t_failed')}`);
  lines.push(r.skippedChat ? `– ${t('shell.feel_t_unread')}` : !k ? `– ${t('shell.feel_t_no_keyboard')}`
    : k.above >= 0 ? `✓ ${t('shell.feel_t_keyboard', { ms: round(k.ms), above: Math.round(k.above) })}` : `✗ ${t('shell.feel_t_covered', { ms: round(k.ms), covered: Math.round(-k.above) })}`);
  if (memory) lines.push(t('shell.feel_t_memory', { before: Math.round(memory.before), after: Math.round(memory.after) }));
  return [...lines, ...pageLines(t, r.pages)];
}

/** One line per number. */
export function reportLines(t: T, result: SpeedResult): string[] {
  const about = { device: deviceName(), build: t(__DEV__ ? 'shell.feel_r_dev' : 'shell.feel_r_release') };
  if (result.kind === 'standard') return standardLines(t, result, about);
  const { report, used } = result, lines = [t('shell.feel_r_run', { ...about, seconds: report.seconds })];
  if (used) {
    if (!used.recorded) lines.push(t('shell.feel_t_unrecorded'));
    for (const what of ['press', 'move'] as const) if (used[what].wanted) lines.push(answerLine(t, what, used[what]));
    lines.push(t('shell.feel_t_blank', { blank: round(used.blank) }));
    if (used.recorded) lines.push(t('shell.feel_t_frames', used.frames));
  }
  return [...lines, ...pageLines(t, report)];
}

export function FeelPage() {
  const t = useT();
  const { herName } = useShell();
  const debug = useDebugMode();
  const running = useSpeedOn();
  const result = useSpeedResult();
  if (!debug) return <Text>{t('shell.memory_locked')}</Text>;

  const lines = result ? reportLines(t, result) : [];

  return (
    <>
      <Text role="caption" color="muted">{t('shell.feel_note', { name: herName })}</Text>
      {__DEV__ ? <Text role="caption" color="danger">{t('shell.feel_dev')}</Text> : null}
      <Card padding="m" gap="s">
        <Text role="caption" color="muted">{t('shell.feel_auto_note', { name: herName })}</Text>
        <Button disabled={running} onPress={startStandard}>{t('shell.feel_auto')}</Button>
      </Card>
      <Card padding="m" gap="s">
        <Text role="caption" color="muted">{t(running ? 'shell.feel_running' : 'shell.feel_free_note')}</Text>
        <Button tone="soft" onPress={running ? () => void stopUse(uiFrames()) : startUse}>{t(running ? 'shell.feel_stop' : 'shell.feel_start')}</Button>
      </Card>
      {!running && lines.length ? (
        <Card padding="m" gap="s">
          {lines.map((line, i) => <Text key={i} role={i ? undefined : 'label'}>{line}</Text>)}
          <Text role="caption" color="muted">{t('shell.feel_r_limit')}</Text>
          <Button tone="ghost" onPress={() => void shareText(lines.join('\n'))}>{t('shell.feel_share')}</Button>
        </Card>
      ) : null}
      {(Platform.OS === 'android' || __DEV__) && !running ? <SurfaceTrial /> : null}
    </>
  );
}
