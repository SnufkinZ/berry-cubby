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
import { openBlueprint } from '../history/packages';
import type { RoomPackageSource } from '../engine/host/layer';
import { roomHistory } from '../shell/roomHistory';
import { rooms } from './rooms/generated';

// Development rooms are not in the room catalog, so they open from their blueprints here,
// with their art kept in the room history as any blueprint's is.
const devSource: RoomPackageSource = {
  readArt: hash => roomHistory.readArt(hash),
  resolve: blueprint => openBlueprint(roomHistory, blueprint, true),
  subscribe: (room, changed) => roomHistory.onChange((id, entry) => { if (id === room && entry.kind !== 'create') changed(); }),
};
const logic = createEngine(platform, rooms, undefined, deviceStore, devSource);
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
    logic: createEngine(platform, rooms, undefined, deviceStore, devSource, clock),
    change(next: number) {
      hour = next;
      listeners.forEach(listener => listener());
    },
  };
}

export function BlockPagesDemo() {
  const [hour, setHour] = useState(12);
  const [preview] = useState(previewClock);
  const setTime = (next: number) => { setHour(next); preview.change(next); };
  const [outlined, setOutlined] = useState(false);
  const [sample, setSample] = useState('practice-board');
  const [zoom, setZoom] = useState(1);
  const [shader, setShader] = useState(true);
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
        {choice('Board', () => setSample('practice-board'))}
        {choice('Cork', () => setSample('today-corkboard'))}
        {choice('Desk', () => setSample('today-desk-sky'))}
        {choice('Chalk', () => setSample('today-chalk'))}
        {choice('Home', () => setSample('today-home'))}
        {choice('Sky lamp', () => setSample('sky-lamp'))}
        {choice('Lights', () => setSample('lights'))}
        {choice(shader ? 'Shader off' : 'Shader on', () => setShader(!shader))}
        {choice('Day', () => setTime(12))}
        {choice('Dusk', () => setTime(18))}
        {choice('Night', () => setTime(0))}
        {sample === 'practice-board' && choice(outlined ? 'Plain' : 'Outline', () => setOutlined(!outlined))}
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
        <PageSettings.Provider value={{ pack: WARM_CABIN, hour, zoom, shader }}>
          <RoomView
            key={sample + String(outlined) + String(shader)}
            room={{ id: sample === 'practice-board' && outlined ? 'practice-board-outline' : sample }}
            kind="app"
            logic={sample === 'sky-lamp' || sample === 'lights' ? preview.logic : logic}
            onProblem={(p) => setProblem(prev => (prev ? prev + '\n' : '') + p.code + ' ' + p.detail)}
          />
        </PageSettings.Provider>
      </View>
    </View>
  );
}
