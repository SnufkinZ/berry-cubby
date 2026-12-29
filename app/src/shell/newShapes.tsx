/** The app's new look for its own rooms, which the user puts on and takes off (docs/design_patch_log.md §5.9). */
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { deviceStore } from '../data/sqlite';
import { Button, Card, Text } from '../design/components';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import { ROOM_PACKAGES, ROOMS } from './config';
import { leaveNewShape, newShape, roomHistory, takeNewShape, type NewShape } from './roomHistory';
import { useShell } from './ShellProvider';

const OWN = Object.keys(ROOMS).filter((room) => Object.hasOwn(ROOM_PACKAGES, room));

export function NewShapesCard() {
  const t = useT();
  const { herName, text } = useShell();
  const [shapes, setShapes] = useState<{ room: string; shape: NonNullable<NewShape> }[]>([]);
  /** The room whose way back waits for a second tap, and the one that did not change. */
  const [asking, setAsking] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const look = useCallback(() => {
    setShapes(OWN.flatMap((room) => {
      try {
        const shape = newShape(room);
        return shape ? [{ room, shape }] : [];
      } catch {
        // Its history cannot be read. The room itself says so when it is opened.
        return [];
      }
    }));
  }, []);
  useEffect(() => {
    let gone = false;
    void Promise.resolve(deviceStore.prepare?.()).then(() => { if (!gone) look(); }).catch(() => undefined);
    const off = roomHistory.onChange(look);
    return () => {
      gone = true;
      off();
    };
  }, [look]);
  if (!shapes.length) return null;
  const attempt = (room: string, work: (room: string) => boolean) => {
    setAsking(null);
    let done = false;
    try {
      done = work(room);
    } catch {
      // Nothing was written: a change of a room is written whole or not at all.
    }
    setFailed(done ? null : room);
  };
  return (
    <Card padding="m">
      <View style={{ gap: space.m }}>
        <Text role="label">{t('shell.shape_title')}</Text>
        {shapes.some(({ shape }) => shape.state === 'offered') ? <Text role="caption" color="muted">{t('shell.shape_note', { name: herName })}</Text> : null}
        {shapes.map(({ room, shape }) => {
          const { title } = ROOMS[room], name = title ? text(title) : room;
          return (
            <View key={room} style={{ gap: space.s }}>
              {shape.state === 'hers' ? <Text role="caption" color="muted">{t('shell.shape_hers', { room: name, name: herName })}</Text> : null}
              {shape.state === 'taken' ? <Text role="caption" color="muted">{t('shell.shape_taken', { room: name })}</Text> : null}
              {shape.state === 'offered' && shape.left ? <Text role="caption">{t('shell.shape_left', { count: shape.left })}</Text> : null}
              {shape.state === 'offered' ? <Button onPress={() => attempt(room, takeNewShape)}>{t('shell.shape_take', { room: name })}</Button> : null}
              {asking === room ? <Text role="caption">{t('shell.shape_loses')}</Text> : null}
              {shape.state === 'taken' ? (
                <Button tone="soft" onPress={() => (shape.loses && asking !== room ? setAsking(room) : attempt(room, leaveNewShape))}>
                  {asking === room ? t('shell.shape_back_sure') : t('shell.shape_back', { room: name })}
                </Button>
              ) : null}
              {failed === room ? <Text role="caption">{t('shell.shape_failed')}</Text> : null}
            </View>
          );
        })}
      </View>
    </Card>
  );
}
