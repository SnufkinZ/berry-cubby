import { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import type { SkyClock } from '../blocks/skyClock';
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
function previewClock() {
  let hour = 12;
  const listeners = new Set<() => void>();
  const clock: SkyClock = {
    read: () => hour,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  return {
    logic: createEngine(platform, rooms, undefined, deviceStore, roomSource, clock),
    change(next: number) {
      hour = next;
      listeners.forEach(listener => listener());
    },
  };
}

export function BlockPagesDemo() {
  const [hour, setHour] = useState(12);
  const [lamp, showLamp] = useState(false);
  const [preview] = useState(previewClock);
  const setTime = (next: number) => { setHour(next); preview.change(next); };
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
        {choice('Day', () => setTime(12))}
        {choice('Dusk', () => setTime(18))}
        {choice('Night', () => setTime(0))}
        {choice(lamp ? 'Practice board' : 'Sky lamp', () => showLamp(!lamp))}
        {!lamp && choice(outlined ? 'Plain' : 'Outline', () => setOutlined(!outlined))}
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
            key={lamp ? 'sky-lamp' : String(outlined)}
            room={{ id: lamp ? 'sky-lamp' : outlined ? 'practice-board-outline' : 'practice-board' }}
            kind="app"
            logic={lamp ? preview.logic : logic}
            onProblem={(p) => setProblem(p.code + ' ' + p.detail)}
          />
        </PageSettings.Provider>
      </View>
    </View>
  );
}
