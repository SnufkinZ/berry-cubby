/** Under a paused room whose code is hers: the user's way back (docs/design_isolated_engine.md §5.4). */
import { useState } from 'react';
import { View } from 'react-native';

import { Button, Card, Text } from '../design/components';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import { goBack, wayBack } from './roomHistory';

export function WayBack({ room, name, onDone }: { room: string; name: string; onDone: () => void }) {
  const t = useT();
  const [way] = useState(() => {
    try {
      return wayBack(room);
    } catch {
      return null; // the history cannot be read; Retry stays
    }
  });
  if (!way) return null;
  return (
    <>
      {way.loses ? <Text role="caption">{t('rooms.undo_code_whole')}</Text> : null}
      <Button tone="ghost" onPress={() => {
        if (goBack(room, way)) onDone();
      }}>{t('rooms.undo_code', { name })}</Button>
    </>
  );
}

/** A room could not be opened with its earlier state (docs/design_data_layer.md §5.3). */
export function AfreshNotice({ onRead }: { onRead: () => void }) {
  const t = useT();
  return (
    <View style={{ position: 'absolute', top: space.xl, start: space.m, end: space.m, zIndex: 100 }}>
      <Card padding="m" gap="s">
        <Text role="body">{t('rooms.afresh')}</Text>
        <Button size="small" onPress={onRead}>{t('shell.data_ok')}</Button>
      </Card>
    </View>
  );
}
