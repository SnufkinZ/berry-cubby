import { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { WARM_CABIN } from '../blocks/packs/warmCabin';
import { deviceStore } from '../data/sqlite';
import { createEngine } from '../engine/host/layer';
import { platform } from '../engine/platform';
import { setDevOverrides, setLanguagePreference } from '../i18n';
import { PageSettings } from '../render/blocks/pageSettings';
import { RoomView } from '../render/RoomView';
import { roomSource } from '../shell/roomHistory';
import { rooms } from './rooms/generated';

const logic = createEngine(platform, rooms, undefined, deviceStore, roomSource);
export function BlockPagesDemo() {
  const [hour, setHour] = useState(12);
  const [outlined, setOutlined] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [problem, setProblem] = useState('');
  function choice(name: string, select: () => void) {
    return (
      <Pressable accessibilityRole="button" onPress={select} style={{ padding: 6 }}>
        <Text>{name}</Text>
      </Pressable>
    );
  }
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' }}>
        {choice('Day', () => setHour(12))}
        {choice('Dusk', () => setHour(18))}
        {choice('Night', () => setHour(0))}
        {choice(outlined ? 'Plain' : 'Outline', () => setOutlined(!outlined))}
        {Platform.OS === 'web' && (
          <>
            {choice('85%', () => setZoom(0.85))}
            {choice('200%', () => setZoom(2))}
          </>
        )}
        {choice('EN', () => {
          setDevOverrides({ pseudo: false });
          void setLanguagePreference('en');
        })}
        {choice('中文', () => {
          setDevOverrides({ pseudo: false });
          void setLanguagePreference('zh-Hans');
        })}
        {choice('Pseudo', () => {
          void setLanguagePreference('en').then(() => setDevOverrides({ pseudo: true }));
        })}
      </View>
      {!!problem && <Text>{problem}</Text>}
      <View style={{ flex: 1, width: 320, maxWidth: '100%' }}>
        <PageSettings.Provider value={{ pack: WARM_CABIN, hour, zoom }}>
          <RoomView
            key={String(outlined)}
            room={{ id: outlined ? 'practice-board-outline' : 'practice-board' }}
            kind="app"
            logic={logic}
            onProblem={(p) => setProblem(p.code + ' ' + p.detail)}
          />
        </PageSettings.Provider>
      </View>
    </View>
  );
}
