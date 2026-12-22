/** The speed test and the canvas comparison, in debug mode (docs/in_process/plan_feel.md §0). */
import { Platform, View } from 'react-native';

import { Button, Card, Text } from '../design/components';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import { setRoomSurface, useRoomSurface } from '../render/blocks/surface';
import { COUNTS, reportOf, speed, STAGES, useSpeedOn, WAITS, type Spread, type SpeedReport } from '../render/speed';
import { useDebugMode } from './debugMode';
import { shareText } from './shareText';
import { useShell } from './ShellProvider';
import { SurfaceTrial } from './SurfaceTrialLoader';
import { keepResult, startStandard, useSpeedResult, type SpeedResult } from './speedRun';
import { uiFrames } from './SpeedWatch';

const round = (ms: number) => (ms < 10 ? Math.round(ms * 10) / 10 : Math.round(ms));

function deviceName(): string {
  // The web has none.
  const c = (Platform.constants ?? {}) as { Brand?: string; Model?: string };
  return [c.Brand, c.Model, `${Platform.OS} ${Platform.Version ?? ''}`].filter(Boolean).join(' ').trim();
}

type T = ReturnType<typeof useT>;

/** One line per number; of the standard test, both canvases beside each other. */
function reportLines(t: T, result: SpeedResult): string[] {
  const about = { device: deviceName(), build: t(__DEV__ ? 'shell.feel_r_dev' : 'shell.feel_r_release') };
  const reports = result.kind === 'free' ? [result.report] : [result.a, result.b];
  const lines = [result.kind === 'free'
    ? t('shell.feel_r_run', { ...about, seconds: result.report.seconds, canvas: t(`shell.feel_canvas_${result.canvas}`) })
    : t('shell.feel_r_standard', about)];
  /** Left out when no report has it. */
  const line = (what: string, value: (r: SpeedReport) => string | undefined) => {
    const [a, b] = reports.map(value);
    if (a === undefined && b === undefined) return;
    const none = t('shell.feel_r_none');
    lines.push(result.kind === 'free' ? t('shell.feel_r_single', { what, a: a ?? none }) : t('shell.feel_r_ab', { what, a: a ?? none, b: b ?? none }));
  };
  const ms = (s: Spread | undefined) => (s?.count ? t('shell.feel_r_ms', { median: round(s.median), p95: round(s.p95) }) : undefined);
  for (const wait of WAITS) {
    if (!reports.some((r) => r.waits[wait])) continue;
    const name = t(`shell.feel_w_${wait}`);
    // A wait nobody saw the end of says so; it is not a zero.
    line(t('shell.feel_m_ready', { what: name }), (r) => r.waits[wait] && (ms(r.waits[wait].ready) ?? t('shell.feel_r_none')));
    line(t('shell.feel_m_drawn', { what: name }), (r) => ms(r.waits[wait]?.drawn));
    line(t('shell.feel_m_blank', { what: name }), (r) => ms(r.waits[wait]?.blank));
    if (reports.some((r) => r.waits[wait]?.missed.count)) {
      line(t('shell.feel_m_missed', { what: name }), (r) => {
        const missed = r.waits[wait]?.missed;
        return t('shell.feel_r_missed', { count: missed?.count ?? 0, max: round(missed?.max ?? 0) });
      });
    }
  }
  line(t('shell.feel_press_ms'), (r) => ms(r.pressMs));
  for (const count of COUNTS) line(t(`shell.feel_c_${count}`), (r) => (r.pressMs.count ? String(r.pressCounts[count]) : undefined));
  for (const stage of STAGES) line(t(`shell.feel_s_${stage}`), (r) => ms(r.stages[stage]));
  for (const f of ['js', 'ui'] as const) {
    line(t(`shell.feel_f_${f}`), (r) => (r[f].count ? t('shell.feel_r_frames', { ...r[f], longest: round(r[f].longest) }) : undefined));
  }
  return lines;
}

export function FeelPage() {
  const t = useT();
  const { herName } = useShell();
  const debug = useDebugMode();
  const running = useSpeedOn();
  const canvas = useRoomSurface() === 'TextureView' ? 'b' : 'a';
  const result = useSpeedResult();
  if (!debug) return <Text>{t('shell.memory_locked')}</Text>;

  const stop = () => {
    const run = speed.stop(uiFrames());
    if (run) keepResult({ kind: 'free', canvas, report: reportOf([run]) });
  };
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
        <Button tone="soft" onPress={running ? stop : speed.start}>{t(running ? 'shell.feel_stop' : 'shell.feel_start')}</Button>
      </Card>
      {!running && lines.length ? (
        <Card padding="m" gap="s">
          {lines.map((line, i) => <Text key={i} role={i ? undefined : 'label'}>{line}</Text>)}
          <Text role="caption" color="muted">{t('shell.feel_r_limit')}</Text>
          <Button tone="ghost" onPress={() => void shareText(lines.join('\n'))}>{t('shell.feel_share')}</Button>
        </Card>
      ) : null}
      {Platform.OS === 'android' ? (
        <Card padding="m" gap="s">
          <Text>{t('shell.feel_canvas', { canvas: t(`shell.feel_canvas_${canvas}`) })}</Text>
          <Text role="caption" color="muted">{t('shell.feel_canvas_note')}</Text>
          <View role="radiogroup" aria-label={t('shell.feel_canvas_note')} style={{ flexDirection: 'row', gap: space.s }}>
            {/* One canvas per test: a change halfway would mix the two. */}
            <Button size="small" tone={canvas === 'a' ? 'primary' : 'soft'} checked={canvas === 'a'} disabled={running} onPress={() => setRoomSurface('SurfaceView')}>{t('shell.feel_use_a')}</Button>
            <Button size="small" tone={canvas === 'b' ? 'primary' : 'soft'} checked={canvas === 'b'} disabled={running} onPress={() => setRoomSurface('TextureView')}>{t('shell.feel_use_b')}</Button>
          </View>
        </Card>
      ) : null}
      {(Platform.OS === 'android' || __DEV__) && !running ? <SurfaceTrial /> : null}
    </>
  );
}
