/**
 * Development-only block canvas demo (plan_block_world milestone 2): the
 * dusk room drawn live with Skia, falling water, a sign, a hidden note,
 * and controls that change the tree so every transition and effect plays.
 */
import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { WARM_CABIN as PACK } from '../blocks/packs/warmCabin';
import { BlockCanvas, type BlockCanvasHandle } from '../render/blocks/BlockCanvas';
import { demoScene, H, START, TEXTS, W } from './blocksDemoScene';

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={{ paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#FFE09A', borderRadius: 8 }}>
      <Text style={{ color: '#482638', fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

export default function BlocksDemo() {
  const [s, set] = useState(START);
  const [last, setLast] = useState('Tap the jar; long-press the notes.');
  const canvas = useRef<BlockCanvasHandle>(null);
  const pieces = useMemo(() => demoScene(s), [s]);
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, alignItems: 'center' }}>
      <BlockCanvas
        ref={canvas}
        pack={PACK}
        w={W}
        h={H}
        pieces={pieces}
        texts={TEXTS}
        onTap={(id, at) => setLast(`tap ${id} at ${at.x},${at.y}${at.block ? ` on ${at.block} (sheet ${at.sheet})` : ''}`)}
      />
      <Text style={{ color: '#482638' }}>{last}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
        <Button label={s.lamp ? 'Remove lamp' : 'Add lamp'} onPress={() => set({ ...s, lamp: !s.lamp })} />
        <Button label="Move plant" onPress={() => set({ ...s, plantX: s.plantX === 76 ? 88 : 76 })} />
        <Button label="Redraw jar" onPress={() => set({ ...s, honey: s.honey === 6 ? 9 : s.honey === 9 ? 2 : 6 })} />
        <Button label={s.sticker ? 'Peel sticker' : 'Cover note'} onPress={() => set({ ...s, sticker: !s.sticker })} />
        <Button label="Confetti" onPress={() => canvas.current?.play('confetti', { x: 53, y: 44 })} />
        <Button label="Hearts" onPress={() => canvas.current?.play('hearts', { x: 84, y: 28 })} />
      </View>
    </ScrollView>
  );
}
