/**
 * Interactive acceptance for the renderer (docs/ui/design_renderer.md §7):
 * sample rooms running in QuickJS, a renderer fault fixture, and a
 * room-width switch (320, 390, 480, wide).
 */
import { useCallback, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { Button, Card, Text } from '../design/components';
import { useTheme } from '../design/theme';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import { createEngine } from '../engine/host/layer';
import { platform } from '../engine/platform';
import type { Problem, RoomKind, RoomRef } from '../protocol/index.ts';
import { RoomView } from '../render/RoomView';
import { brokenLogic } from './brokenRoom';
import { rooms } from './rooms/generated';

import { deviceStore } from '../data/sqlite';
const logic = createEngine(platform, rooms, undefined, deviceStore);
const WIDTHS = [320, 390, 480, 0] as const; // 0 = the full available width

const SAMPLES: { ref: RoomRef; kind: RoomKind; title: string }[] = [
  { ref: { id: 'open-tasks' }, kind: 'app', title: 'gallery.open_tasks' },
  { ref: { id: 'flashcards' }, kind: 'app', title: 'gallery.room_flash' },
  { ref: { id: 'faults' }, kind: 'app', title: 'gallery.engine_faults' },
  { ref: { id: 'reminders' }, kind: 'app', title: 'gallery.room_remind' },
  { ref: { id: 'scoreboard' }, kind: 'app', title: 'gallery.room_score' },
  { ref: { id: 'scene' }, kind: 'her', title: 'gallery.room_scene' },
];
const BROKEN: RoomRef = { id: 'broken' };

function Frame({ width, children }: { width: number; children: ReactNode }) {
  const s = useTheme().semantic;
  return (
    <View
      style={{
        width: width || '100%',
        maxWidth: '100%',
        alignSelf: 'center',
        borderWidth: 1,
        borderColor: s['control-border'],
        borderRadius: 12,
        overflow: 'hidden',
      }}
    >
      {children}
    </View>
  );
}

export function RoomsDemo() {
  const t = useT();
  const [width, setWidth] = useState<number>(390);
  const [problems, setProblems] = useState<string[]>([]);
  const collect = useCallback(
    (room: string) => (p: Problem) => setProblems((list) => [...list, `${room} · ${p.code}${p.node ? ` · ${p.node}` : ''}: ${p.detail}`]),
    [],
  );
  return (
    <View style={{ gap: space.l }}>
      <Card color="lavender">
        <Text role="label">{t('gallery.room_width')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
          {WIDTHS.map((w) => (
            <Button key={w} size="small" tone={width === w ? 'primary' : 'ghost'} onPress={() => setWidth(w)}>
              {w ? String(w) : t('gallery.width_wide')}
            </Button>
          ))}
        </View>
      </Card>
      {SAMPLES.map((s) => (
        <View key={s.ref.id} style={{ gap: space.s }}>
          <Text role="headline">{t(s.title)}</Text>
          <Frame width={width}>
            <RoomView room={s.ref} kind={s.kind} logic={logic} scroll={false} onProblem={collect(s.ref.id)} />
          </Frame>
        </View>
      ))}
      <View style={{ gap: space.s }}>
        <Text role="headline">{t('gallery.room_broken')}</Text>
        <Frame width={width}>
          <RoomView room={BROKEN} kind="app" logic={brokenLogic} scroll={false} onProblem={collect('broken')} />
        </Frame>
      </View>
      <Card>
        <Text role="label">{t('gallery.problems')}</Text>
        {problems.length ? (
          problems.map((p, i) => (
            <Text key={i} role="caption" color="muted">
              {p}
            </Text>
          ))
        ) : (
          <Text role="caption" color="muted">
            {t('gallery.no_problems')}
          </Text>
        )}
      </Card>
    </View>
  );
}
