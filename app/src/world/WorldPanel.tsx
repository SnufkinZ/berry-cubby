/** The engine's panel (docs/ui/design_world_engine.md §7.1): what it did, its own test, and what the author can try. */
import { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import type { FrameCallback } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Card, Text } from '../design/components';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import { shareText } from '../shell/shareText';
import { block, BLOCK_MS, checkEngine, verdicts, type Answered, type EngineReport, type Verdict } from './check';
import type { Flow } from './frames';
import type { Home } from './home';
import { tallies } from './products';
import type { Stage } from './stage';

export interface PanelSettings {
  picture: 'system' | 'lit' | 'flat';
  blur: boolean;
  /** Seconds the camera takes most of its way in. */
  response: number;
}
const PICTURES = ['system', 'lit', 'flat'] as const;
const CAMERAS = [['crisp', 0.3], ['medium', 0.42], ['soft', 0.6]] as const;
/** Time to put the finger back on the world before the app is held up. */
const BLOCK_AFTER_MS = 1_500;

type T = ReturnType<typeof useT>;
const round = (ms: number) => (ms < 10 ? Math.round(ms * 10) / 10 : Math.round(ms));

const percent = (part: number) => Math.round(100 * part);
/** Passed, failed, or not for this phone to say. */
const MARKS: Record<'true' | 'false' | 'null', string> = { true: '✓', false: '✗', null: '–' };

export function reportLines(t: T, r: EngineReport): string[] {
  const passed = verdicts(r);
  const line = (ok: Verdict, key: string, values: Record<string, string | number> = {}) => `${MARKS[`${ok}`]} ${t(`shell.world_r_${key}`, values)}`;
  const flow = (f: Flow) => ({
    fps: round(f.fps), rate: f.rate ? [...new Set([f.rate.low, f.rate.high].map(Math.round))].join('–') : '?',
    missed: f.missed, late: f.late, frames: f.shown, long: f.long, longest: round(f.longest),
  });
  const answer = (a: Answered) => ({ median: a.frames.median, p95: a.frames.p95, ms: round(a.ms.p95), done: a.done, wanted: a.wanted });
  const { knocks: k, preparing: p } = r;
  const lumps = [...r.lumps].sort(([, x], [, y]) => y.longest - x.longest)
    .map(([name, l]) => line(l.over === 0, 'lump', { name: t(`shell.world_l_${name}`), longest: round(l.longest), over: l.over, count: l.count }));
  return [
    t(r.recorded ? 'shell.world_r_recorded' : 'shell.world_r_unrecorded', { best: Math.round(r.best) }),
    line(passed.swipe, 'swipe', flow(r.swipe)),
    line(passed.press, 'press', answer(r.press)),
    line(passed.busy, 'busy', answer(r.busyPress)),
    line(passed.hard, 'hard', r.hard),
    line(passed.products, 'products', { products: r.products }),
    line(passed.move, 'move', answer(r.move)),
    line(passed.landed, r.landed ? 'landed' : 'lost'),
    line(passed.knocks, 'knocks', { wanted: k.wanted, direct: k.direct, later: k.later, silent: k.silent, ms: round(k.ms.p95) }),
    ...(k.running === false ? [line(false, 'mute')] : []),
    line(passed.prepareWork, 'prepare_work', { times: p.times, press: percent(p.work.press), echo: percent(p.work.echo), swipe: percent(p.work.swipe) }),
    line(passed.prepareSwipe, 'prepare_swipe', flow(p.swipe)),
    line(passed.preparePress, 'prepare_press', answer(p.press)),
    line(passed.prepareEcho, 'prepare_echo', { alone: round(p.echoAlone.median), busy: round(p.echo.p95), done: p.echoes }),
    ...lumps,
  ];
}

export function WorldPanel({ home, stage, counting, settings, onSettings, saving, problems, scale }: {
  home: Home; stage: Stage; counting: FrameCallback; settings: PanelSettings; onSettings: (s: PanelSettings) => void;
  saving: boolean; problems: string[]; scale: number;
}) {
  const t = useT();
  const safe = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<EngineReport | null>(null);
  const cancelled = useRef(false);
  useEffect(() => () => {
    cancelled.current = true;
  }, []);

  const c = (Platform.constants ?? {}) as { Brand?: string; Model?: string };
  const about = [
    t('shell.world_about', { device: [c.Brand, c.Model, `${Platform.OS} ${Platform.Version ?? ''}`].filter(Boolean).join(' ').trim(), scale,
      build: t(__DEV__ ? 'shell.feel_r_dev' : 'shell.feel_r_release'),
      picture: t(saving ? 'shell.world_picture_flat' : 'shell.world_picture_lit'), blur: t(settings.blur ? 'shell.world_on' : 'shell.world_off') }),
    ...home.readiness.map((r) => t(`shell.world_ready_${r.how}`, { place: t(`shell.world_place_${r.place === 'world-today' ? 'today' : 'her'}`), ms: Math.round(r.ms), turn: round(r.longestTurn), why: r.why ?? '' })),
    t('shell.world_misses', { count: home.misses }),
    t('shell.world_memory', { size: round(home.places.reduce((sum, p) => sum + p.imageBytes(), 0) / 2 ** 20) }),
  ];
  const work = [...tallies()].filter(([, n]) => n.ran + n.reused > 0)
    .map(([name, n]) => t('shell.world_product', { name: t(`shell.world_p_${name}`), ran: n.ran, reused: n.reused, ms: Math.round(n.ms) }));
  const lines = [...about, ...(report ? reportLines(t, report) : []), ...work, ...problems];

  const start = async () => {
    setOpen(false);
    setRunning(true);
    cancelled.current = false;
    counting.setActive(true);
    const result = await checkEngine(stage, home, () => cancelled.current).catch(() => null);
    counting.setActive(false);
    if (cancelled.current) return;
    setRunning(false);
    if (result) setReport(result);
    setOpen(true);
  };
  const choice = (key: string, on: boolean, select: () => void) => (
    <Button key={key} size="small" tone={on ? 'primary' : 'soft'} checked={on} onPress={select}>{t(`shell.world_${key}`)}</Button>
  );
  const row = (title: string, buttons: React.ReactNode) => (
    <View style={{ gap: space.xs }}>
      <Text role="label">{t(`shell.world_${title}`)}</Text>
      <View role="radiogroup" aria-label={t(`shell.world_${title}`)} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>{buttons}</View>
    </View>
  );
  if (running) {
    return (
      <View testID="world-checking" onStartShouldSetResponder={() => true} style={{ position: 'absolute', inset: 0, paddingTop: safe.top + space.s, alignItems: 'center' }}>
        <Card padding="s"><Text role="caption">{t('shell.world_running')}</Text></Card>
      </View>
    );
  }
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: safe.top + space.xs, left: space.m, right: space.m, bottom: safe.bottom + 100, gap: space.s }}>
      <View pointerEvents="box-none" style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
        <Button size="small" tone="soft" onPress={() => setOpen(!open)}>{t(open ? 'shell.world_close' : 'shell.world_open')}</Button>
      </View>
      {open ? (
        <ScrollView contentContainerStyle={{ paddingBottom: space.m }}>
          <Card padding="m" gap="m">
            <Text role="caption" color="muted">{t('shell.world_note')}</Text>
            <Button onPress={() => void start()}>{t('shell.world_check')}</Button>
            {row('picture', PICTURES.map((p) => choice(`picture_${p}`, settings.picture === p, () => onSettings({ ...settings, picture: p }))))}
            {row('camera', CAMERAS.map(([key, response]) => choice(`camera_${key}`, settings.response === response, () => onSettings({ ...settings, response }))))}
            {row('blur', [choice('on', settings.blur, () => onSettings({ ...settings, blur: true })), choice('off', !settings.blur, () => onSettings({ ...settings, blur: false }))])}
            <Button tone="soft" onPress={() => { setOpen(false); setTimeout(() => block(2 * BLOCK_MS), BLOCK_AFTER_MS); }}>{t('shell.world_block')}</Button>
            <Text role="caption" color="muted">{t('shell.world_block_note')}</Text>
            {lines.map((line, i) => <Text key={i} role="caption">{line}</Text>)}
            <Button tone="ghost" onPress={() => void shareText(lines.join('\n'))}>{t('shell.feel_share')}</Button>
          </Card>
        </ScrollView>
      ) : null}
    </View>
  );
}
