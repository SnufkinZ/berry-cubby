/** The user's own stickers over the input: a tap sends one, a long press offers to take it out (navigation §4.7). */
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { stickerLibrary } from '../agent/appMind';
import type { Kept } from '../agent/stickers/library';
import { Button, Text } from '../design/components';
import { useTheme } from '../design/theme';
import { radius, space } from '../design/tokens';
import { useT } from '../i18n';
import { useShell } from './ShellProvider';
import { StickerView } from './StickerView';

const SIDE = 72;

export function StickerShelf({ onSend }: { onSend: (kept: Kept) => void }) {
  const t = useT();
  const s = useTheme().semantic;
  const { herName } = useShell();
  const [list, setList] = useState<Kept[]>();
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    let mounted = true;
    const read = () => void stickerLibrary().list().then((all) => mounted && setList(all)).catch(() => mounted && setList([]));
    read();
    const off = stickerLibrary().subscribe(read);
    return () => { mounted = false; off(); };
  }, []);
  if (!list) return null;
  return (
    <View testID="sticker-shelf" style={{ backgroundColor: s['surface-raised'], borderRadius: radius.m, padding: space.s, gap: space.s }}>
      {list.length ? (
        <ScrollView style={{ maxHeight: 2.5 * (SIDE + space.s) }} contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }} keyboardShouldPersistTaps="handled">
          {list.map((k) => {
            const label = k.kind === 'sticker' ? t('shell.library_send', { sticker: k.sticker.name }) : t('shell.library_send_picture');
            const hold = () => setSelected(k.id);
            const send = () => { setSelected(null); onSend(k); };
            return (
              <View key={k.id} style={{ width: SIDE, height: SIDE, alignItems: 'center', justifyContent: 'center', borderRadius: radius.s, backgroundColor: selected === k.id ? s['surface-sunken'] : undefined }}>
                {k.kind === 'sticker' ? <StickerView sticker={k.sticker} side={SIDE - space.s} label={label} onPress={send} onHold={hold} /> : (
                  <Pressable role="button" aria-label={label} onPress={send} onLongPress={hold}>
                    <Image cachePolicy="memory" source={{ uri: k.picture.url }} style={{ width: SIDE - space.s, height: SIDE - space.s }} contentFit="contain" />
                  </Pressable>
                )}
              </View>
            );
          })}
        </ScrollView>
      ) : <Text role="caption" color="muted">{t('shell.library_empty', { name: herName })}</Text>}
      {selected ? (
        <View style={{ flexDirection: 'row', gap: space.s }}>
          <Button size="small" tone="soft" onPress={() => { setSelected(null); void stickerLibrary().remove(selected).catch((error) => console.warn('[stickers] not removed', error)); }}>{t('shell.library_remove')}</Button>
          <Button size="small" tone="ghost" onPress={() => setSelected(null)}>{t('shell.chat_delete_cancel')}</Button>
        </View>
      ) : null}
    </View>
  );
}
