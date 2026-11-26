/**
 * Development-only block canvas demo (plan_block_world milestone 2): the
 * review room drawn live with Skia, falling water, a sign, a hidden note,
 * and controls that change the tree so every transition and effect plays.
 */
import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { art1, ellipse, rect, sheet, tile } from '../blocks/build';
import { WARM_CABIN as PACK } from '../blocks/packs/warmCabin';
import { seedOf } from '../blocks/pattern';
import type { Art } from '../blocks/types';
import { BlockCanvas, type BlockCanvasHandle, type CanvasPiece, type TextFrame } from '../render/blocks/BlockCanvas';

const W = 106;
const H = 96;

const hashArt = (a: Art) => seedOf(JSON.stringify(a)).toString(36);
const p = (id: string, a: Art, x: number, y: number, kind?: CanvasPiece['kind']): CanvasPiece => ({ id, hash: hashArt(a), art: a, x, y, kind });

function jar(level: number): Art {
  return {
    grain: 'block',
    base: [
      sheet(10, 11, (x, y) => (y >= 11 - level && x >= 1 && x <= 8 ? 'paint:honey' : null)),
      sheet(10, 11, (x, y) => (y === 0 ? (x >= 2 && x <= 7 ? 'leather:cognac' : null) : 'glass:honey')),
    ],
  };
}

function scene(s: { lamp: boolean; plantX: number; honey: number; sticker: boolean }): CanvasPiece[] {
  const out: CanvasPiece[] = [
    p('wall', art1(tile(W, 46, 'plaster:custard')), 0, 0),
    p('floor', art1(tile(W, 26, 'planks:oak')), 0, 46),
    p('frame', art1(rect(30, 22, 'log:birch')), 8, 5),
    p('sky', art1(rect(26, 18, 'paint:sky')), 10, 7),
    p('cloud', art1(ellipse(12, 5, 'cloud:cream')), 13, 10),
    p('pane', art1(rect(26, 18, 'glass:clear')), 10, 7),
    p('shelf', art1(rect(34, 3, 'planks:walnut')), 62, 20),
    p('jar', jar(s.honey), 66, 9, 'tap-area'),
  ];
  if (s.lamp)
    out.push(
      p('lamp-rod', art1(rect(1, 10, 'metal:brass')), 52, 0),
      p('lamp-cap', art1(rect(5, 1, 'metal:bronze')), 50, 9),
      p('lamp', art1(sheet(7, 4, (x, y) => (y === 0 && (x === 0 || x === 6) ? null : 'glow:candle'))), 49, 10),
    );
  out.push(
    p('leg-a', art1(rect(3, 9, 'planks:walnut')), 7, 52),
    p('leg-b', art1(rect(3, 9, 'planks:walnut')), 54, 52),
    p('desk', art1(rect(60, 3, 'planks:walnut')), 4, 50),
    p('board', art1(rect(30, 20, 'planks:walnut')), 8, 31),
    p('note', art1(rect(26, 16, 'dotted:vanilla')), 10, 33),
    p('tape', art1(rect(10, 3, 'washi:coral')), 18, 31),
    p('board-b', art1(rect(20, 14, 'planks:walnut')), 39, 35),
    p('torn', art1(rect(16, 10, 'torn:ivory')), 41, 37),
    p('fern', art1(ellipse(16, 12, 'leaves:fern')), s.plantX, 30),
    p('pot', art1(sheet(12, 10, (x, y) => (y < 2 ? 'brick:clay' : x >= (y - 2) / 4 && x < 12 - (y - 2) / 4 ? 'brick:clay' : null))), s.plantX + 2, 40),
    p('rug', art1(rect(30, 8, 'wool:berry')), 66, 58),
    p('puddle', art1(ellipse(14, 5, 'water:pool')), 20, 62),
    // outside: a bank, falling water and its pool
    p('bank', art1(tile(W, 24, 'soil:loam')), 0, 72),
    p('grass', art1(tile(W, 2, 'grass:meadow')), 0, 72),
    p('rock', art1(rect(14, 8, 'stone:granite')), 80, 74),
    p('fall', art1(rect(6, 12, 'stream:brook')), 84, 74),
    p('pool', art1(ellipse(30, 8, 'water:brook')), 72, 86),
  );
  if (s.sticker) out.push(p('sticker', art1(rect(2, 6, 'paint:rose')), 48, 39));
  return out;
}

const TEXTS: TextFrame[] = [
  { node: 'note', text: '草莓 · Berry', x: 10, y: 35, w: 26, h: 12, colour: 'ink', size: 12 },
  // pale words on pale paper: hard to read until revealed
  { node: 'torn', text: '128', x: 41, y: 39, w: 16, h: 6, colour: 'paper', size: 11 },
];

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={{ paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#FFE09A', borderRadius: 8 }}>
      <Text style={{ color: '#482638', fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

export default function BlocksDemo() {
  const [s, set] = useState({ lamp: true, plantX: 76, honey: 6, sticker: false });
  const [last, setLast] = useState('Tap the jar; long-press the notes.');
  const canvas = useRef<BlockCanvasHandle>(null);
  const pieces = useMemo(() => scene(s), [s]);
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
