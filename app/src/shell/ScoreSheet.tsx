/**
 * The music page (docs/design_music.md §4.5): over the current page, the
 * title, each voice's instrument as a coloured key, the notes flowing
 * toward a "now" line in the pack's colours, play, pause and stop, and a
 * scrub along the progress bar. Closing it does not stop the music.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Pressable, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { WARM_CABIN } from '../blocks/packs/warmCabin';
import { particleColour } from '../blocks/effects';
import type { BlockRef } from '../blocks/types';
import { Button, Card, Switch, Text } from '../design/components';
import { useTheme } from '../design/theme';
import { chrome, radius, space, withAlpha } from '../design/tokens';
import { useT } from '../i18n';
import { parseScore } from '../music/abc';
import { num } from '../music/fraction';
import { INSTRUMENTS, isInstrument } from '../music/instruments';
import {
  closeScore, musicEnabled, musicPosition, pauseMusic, playMusic, resumeMusic, seekMusic, setMusicEnabled, stopMusic, subscribeMusic, useMusic, useScoreSheet, type OpenSheet,
} from '../music/music';
import { wallGrid } from '../music/wall';
import { columnWidth } from '../render/layout/RoomFrame';
import { roomHistory } from './roomHistory';

/** Seconds of music across the flow, and where "now" stands in it. */
const WINDOW_S = 6;
const NOW_AT = 0.25;
const FLOW_HEIGHT = 160;
const BACKING: BlockRef = 'leather:cocoa';

const hex = (n: number | null, fallback: string) => (n === null ? fallback : `#${n.toString(16).padStart(6, '0')}`);
export const blockColour = (ref: string, fallback: string) => hex(particleColour(WARM_CABIN, ref as BlockRef), fallback);

export function ScoreSheet() {
  const sheet = useScoreSheet();
  if (!sheet) return null;
  return <SheetBody key={`${sheet.room}/${sheet.name}`} sheet={sheet} />;
}

/** The score's text in the room now; a change, undo or restore redraws the sheet. */
function useScoreText(room: string, name: string): string | undefined {
  const read = () => roomHistory.existingHead(room)?.document.scores?.[name];
  const [text, setText] = useState(read);
  useEffect(() => roomHistory.onChange((r) => r === room && setText(roomHistory.existingHead(room)?.document.scores?.[name])), [room, name]);
  return text;
}

/** The player's clock, read each frame while the score plays. */
function usePosition(running: boolean): number {
  const [pos, setPos] = useState(musicPosition);
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    const tick = () => {
      setPos(musicPosition());
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running]);
  // Paused or waiting, the store's position is the answer; the store re-renders on change.
  return running ? pos : musicPosition();
}

function SheetBody({ sheet }: { sheet: OpenSheet }) {
  const t = useT();
  const s = useTheme().semantic;
  const safe = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const music = useMusic();
  const on = useSyncExternalStore(subscribeMusic, musicEnabled, musicEnabled);
  const text = useScoreText(sheet.room, sheet.name);
  const score = useMemo(() => (text === undefined ? null : parseScore(text, sheet.name)), [text, sheet.name]);
  const grid = useMemo(() => (score ? wallGrid(score) : null), [score]);
  const mine = music.room === sheet.room && music.name === sheet.name && music.status !== 'idle';
  const pos = usePosition(mine && music.status === 'playing');
  const [flowWidth, setFlowWidth] = useState(0);
  const scrim = withAlpha(s[chrome.scrim.color], chrome.scrim.opacity);

  const length = score ? num(score.length) * score.secondsPerWhole : 0;
  const now = mine ? pos : 0;
  const broken = !!score?.issues.some((i) => i.level === 'error');
  const colours = useMemo(
    () => score?.voices.map((v) => blockColour(isInstrument(v.instrument) ? INSTRUMENTS[v.instrument].block : BACKING, s['ink-muted'])) ?? [],
    [score, s],
  );

  const play = () => {
    if (!score || text === undefined) return;
    if (mine && music.status === 'paused') void resumeMusic();
    else if (mine && music.status === 'playing') pauseMusic();
    else void playMusic(sheet.room, sheet.name, text, music.loop && mine);
  };
  const scrub = (x: number, w: number) => {
    if (!mine || w <= 0) return;
    seekMusic((Math.max(0, Math.min(x, w)) / w) * length);
  };

  const playing = mine && (music.status === 'playing' || music.status === 'loading');
  const caption = !score
    ? t('shell.music_gone')
    : !on
      ? t('shell.music_off')
      : broken
        ? t('shell.music_broken')
        : mine && music.status === 'waiting'
          ? t('shell.music_waiting')
          : mine && music.status === 'loading'
            ? t('shell.music_loading')
            : null;

  return (
    <View style={{ position: 'absolute', inset: 0 }} aria-modal role="dialog" aria-label={t('shell.music_sheet', { title: score?.title ?? sheet.name })}>
      <Pressable role="button" aria-label={t('shell.dialog_close')} onPress={closeScore} style={{ position: 'absolute', inset: 0, backgroundColor: scrim }} />
      <View style={{ position: 'absolute', bottom: safe.bottom + space.m, alignSelf: 'center', width: columnWidth(width), paddingHorizontal: space.m }}>
        <Card padding="m" gap="m">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
            <View style={{ flex: 1 }}>
              <Text role="title">{score?.title || sheet.name}</Text>
            </View>
            <Button tone="ghost" size="small" onPress={closeScore}>{t('shell.dialog_close')}</Button>
          </View>

          {score && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
              {score.voices.map((v, i) => (
                <View key={v.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
                  <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: colours[i] }} />
                  <Text role="caption" color="muted">
                    {isInstrument(v.instrument) ? t(`shell.instrument_${v.instrument}`) : v.instrument}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {score && grid && (
            <View
              onLayout={(e: LayoutChangeEvent) => setFlowWidth(e.nativeEvent.layout.width)}
              style={{ height: FLOW_HEIGHT, borderRadius: radius.s, overflow: 'hidden', backgroundColor: blockColour(BACKING, '#1c1a22') }}
            >
              {flowWidth > 0 && <Flow score={score} grid={grid} colours={colours} now={now} width={flowWidth} line={s['accent-highlight']} />}
            </View>
          )}

          {caption && <Text role="caption" color="muted">{caption}</Text>}
          {mine && !!music.missing?.length && (
            <Text role="caption" color="muted">
              {t('shell.music_missing', { list: music.missing.map((m) => (isInstrument(m) ? t(`shell.instrument_${m}`) : m)).join(', ') })}
            </Text>
          )}

          {score && !broken && on && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m }}>
              <Button tone="primary" size="small" onPress={play}>{t(playing ? 'shell.music_pause' : 'shell.music_play')}</Button>
              {mine && <Button tone="ghost" size="small" onPress={() => stopMusic()}>{t('shell.music_stop')}</Button>}
              <Scrub value={now} max={length} onScrub={scrub} enabled={mine} />
              <Text role="caption" color="muted">{`${clock(now)} / ${clock(length)}`}</Text>
            </View>
          )}
        </Card>
      </View>
    </View>
  );
}

const clock = (sec: number) => {
  const whole = Math.max(0, Math.floor(sec));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

/** The progress bar, which a touch moves along. */
function Scrub({ value, max, onScrub, enabled }: { value: number; max: number; onScrub: (x: number, w: number) => void; enabled: boolean }) {
  const t = useT();
  const s = useTheme().semantic;
  const [w, setW] = useState(0);
  const ratio = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <Pressable
      role="slider"
      aria-label={t('shell.music_progress')}
      aria-valuemin={0}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(value)}
      disabled={!enabled}
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      onPress={(e) => {
        // The web's press event has the offset, not locationX.
        const n = e.nativeEvent as { locationX?: number; offsetX?: number };
        onScrub(n.locationX ?? n.offsetX ?? NaN, w);
      }}
      style={{ flex: 1, height: 28, justifyContent: 'center' }}
    >
      <View style={{ height: 6, borderRadius: radius.full, backgroundColor: s['surface-sunken'], overflow: 'hidden' }}>
        <View style={{ width: `${ratio * 100}%`, height: '100%', backgroundColor: s['action-primary'] }} />
      </View>
    </Pressable>
  );
}

/** The notes as runs of colour moving right to left past the "now" line. */
function Flow({ score, grid, colours, now, width, line }: {
  score: ReturnType<typeof parseScore>;
  grid: ReturnType<typeof wallGrid>;
  colours: string[];
  now: number;
  width: number;
  line: string;
}) {
  const stepS = num(grid.step) * score.secondsPerWhole;
  const perS = width / WINDOW_S;
  const nowX = width * NOW_AT;
  const rowH = Math.max(2, Math.min(10, (FLOW_HEIGHT - 8) / Math.max(1, grid.rows)));
  const top = (FLOW_HEIGHT - rowH * grid.rows) / 2;
  const from = now - WINDOW_S * NOW_AT;
  const to = from + WINDOW_S;
  const runs = grid.runs.filter((r) => r.to * stepS > from && r.from * stepS < to);
  return (
    <Svg width={width} height={FLOW_HEIGHT}>
      {runs.map((r, i) => {
        const x = nowX + (r.from * stepS - now) * perS;
        const w = Math.max(2, (r.to - r.from) * stepS * perS - 1);
        const sounding = r.from * stepS <= now && r.to * stepS > now;
        return (
          <Rect key={i} x={x} y={top + r.row * rowH} width={w} height={rowH - 1} rx={1}
            fill={colours[r.voice] ?? line} opacity={r.to * stepS <= now ? 0.35 : sounding ? 1 : 0.8} />
        );
      })}
      <Line x1={nowX} x2={nowX} y1={0} y2={FLOW_HEIGHT} stroke={line} strokeWidth={2} />
    </Svg>
  );
}

/** Settings' Music switch (§5.3): off, nothing plays and the walls stay dark. */
export function MusicSettingsCard() {
  const t = useT();
  const on = useSyncExternalStore(subscribeMusic, musicEnabled, musicEnabled);
  return (
    <Card padding="m" gap="s">
      <Text role="label">{t('shell.music_title')}</Text>
      <Switch label={t('shell.music_switch')} on={on} onChange={(v) => void setMusicEnabled(v)} />
      <Text role="caption" color="muted">{t('shell.music_note')}</Text>
    </Card>
  );
}
