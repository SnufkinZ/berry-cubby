import { useLocalSearchParams, useRoute } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '../design/components';
import { useT } from '../i18n';
import { RoomScreen } from '../shell/screens';
import { useShell } from '../shell/ShellProvider';
import { roomHistory } from '../shell/roomHistory';
import { deviceStore } from '../data/sqlite';
import { packageFromDocument } from '../history/packages';

/** Only the gallery's explicit typing-test link arms this one-shot listener. */
export function HistoryTypingSheet() {
  const params = useLocalSearchParams(),
    route = useRoute(),
    shell = useShell(),
    t = useT();
  const instance = shell.instanceFor(route.key),
    session = shell.sessionFor('today');
  const enabled = params._historyTest === '1' && params.roomId === 'today' && params.page === 'add';
  const skin = params._historySkin;
  const [status, setStatus] = useState('');
  useEffect(() => {
    if (!enabled || !session || !instance || typeof skin !== 'string') return;
    const field = instance + '/draft';
    let fired = false,
      expected = '',
      version = 0;
    const off = session.store.subscribeNode(field, () => {
      if (expected && deviceStore.load('today')?.hash === expected) {
        setStatus(t('history.reloaded', { n: version }));
        off();
        return;
      }
      if (fired || !session.store.getInputView(field)?.pending) return;
      fired = true;
      try {
        const id = roomHistory.requestId(),
          base = roomHistory.head('today').version;
        const r = roomHistory.change({
          room: 'today',
          actor: 'her',
          size: 'small',
          base,
          reason: 'Typing acceptance',
          patch: { id, ops: [{ op: 'set', node: 'draft', props: { skin } }] },
        });
        if (!r.ok) throw Error(r.reason);
        version = r.version;
        expected = packageFromDocument('today', roomHistory.head('today').document).hash;
      } catch (e) {
        setStatus(String(e));
      }
    });
    return off;
  }, [enabled, session, instance, t, skin]);
  return (
    <View style={{ flex: 1 }}>
      <RoomScreen />
      {enabled && !!status && <Text>{status}</Text>}
    </View>
  );
}
