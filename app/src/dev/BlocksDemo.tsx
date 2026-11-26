/**
 * Development-only block canvas demo (plan_block_world milestone 2): the
 * dusk room drawn live with Skia, falling water, a sign, a hidden note,
 * and controls that change the tree so every transition and effect plays.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { PixelRatio, Pressable, ScrollView, Text, View, type GestureResponderEvent } from 'react-native';

import type { CanvasRef } from '@shopify/react-native-skia';
import { CanvasProbeContext, readProbePixels } from '../render/blocks/canvasProbe';
import { blockPt } from '../blocks/grid';
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import { WARM_CABIN as PACK } from '../blocks/packs/warmCabin';
import { BlockCanvas, type BlockCanvasHandle } from '../render/blocks/BlockCanvas';
import { demoScene, materialStudy, todayStudy, todayTexts, H, START, TEXTS, W } from './blocksDemoScene';

function Button({ label, onPress, active }: { label: string; onPress: () => void; active?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 10,
        backgroundColor: active ? '#E3BA79' : '#FFE09A',
        borderRadius: 8,
      }}
    >
      <Text style={{ color: '#482638', fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

export default function BlocksDemo() {
  const [s, set] = useState(START);
  const [last, setLast] = useState('Tap the jar; long-press the notes.');
  const canvas = useRef<BlockCanvasHandle>(null);
  const [on, setOn] = useState(true);
  const [block, setBlock] = useState(false);
  const [hour, setHour] = useState<number>();
  const [lamp, setLamp] = useState({ x: 49, y: 9 });
  const measured = useRef('');
  const probeCanvas = useRef<CanvasRef>(null);
  const reference = useRef<Awaited<ReturnType<typeof readProbePixels>>>(null);
  const onBuild = useCallback((m: { firstMs: number; loopMs: number; tiles: number }) => {
    if (measured.current) {
      console.info('BLOCK_MEASURE ' + JSON.stringify({ kind: measured.current, ...m }));
      measured.current = '';
    }
  }, []);
  const armOrigin = useRef(lamp);
  async function timeDrag() {
    armOrigin.current = lamp;
    reference.current = (await readProbePixels(probeCanvas.current, W, H)) ?? null;
    setLast(reference.current ? 'Drag armed' : 'Snapshot unavailable');
  }
  const [study, setStudy] = useState('Dusk room');
  const [far, setFar] = useState(true);
  const original = useMemo(
    () =>
      study === 'Today study'
        ? todayStudy
        : study === 'Materials'
          ? materialStudy(s, far)
          : demoScene(s),
    [s, study, far],
  );
  const texts = useMemo(
    () =>
      study === 'Today study'
        ? todayTexts
        : study === 'Materials'
          ? TEXTS.map((t, i) => ({ ...t, lit: i === 0 ? 0 : 1 }))
          : TEXTS,
    [study],
  );
  const pieces = useMemo(
    () =>
      original.map((p) =>
        p.id === 'lamp' || p.id === 'lamp-rod' ? { ...p, x: p.x + lamp.x - 49, y: p.y + lamp.y - 9 } : p,
      ),
    [original, lamp],
  );
  const observeCell = useCallback((left: number, top: number, at: number) => {
    const before = reference.current;
    if (before && Math.hypot(left - armOrigin.current.x, top - armOrigin.current.y) > 7) {
      reference.current = null;
      const px = left + 5.5,
        py = top + 4.5;
      const sample = (s: NonNullable<typeof before>) => {
        const i = 4 * (Math.floor((py * s.h) / H) * s.w + Math.floor((px * s.w) / W));
        return s.bytes[i] + s.bytes[i + 1];
      };
      const baseline = sample(before);
      const dispatchMs = Date.now() - at;
      let attempts = 0,
        snapshotMs = 0;
      const check = async () => {
        const readStart = Date.now();
        attempts++;
        const after = await readProbePixels(probeCanvas.current, W, H, { x: px, y: py });
        snapshotMs += Date.now() - readStart;
        if (!after) return;
        const value = after.bytes[0] + after.bytes[1],
          ms = Date.now() - at;
        if (value > baseline + 20 || ms > 2500) {
          const verified = value > baseline + 20;
          console.info(
            'BLOCK_MEASURE ' +
              JSON.stringify({
                kind: 'drag',
                ms,
                verified,
                baseline,
                value,
                dispatchMs,
                attempts,
                snapshotMs,
              }),
          );
          setLast(verified ? 'Drag verified' : 'Drag sample inconclusive');
        } else requestAnimationFrame(() => void check());
      };
      void check();
    }
  }, []);
  const probe = useMemo(() => ({ canvas: probeCanvas, onCell: observeCell }), [observeCell]);
  const drag = useMemo(
    () => ({
      id: 'lamp',
      companions: ['lamp-rod'],
      bounds: { minX: 0, maxX: W - 11, minY: 0, maxY: H - 5 },
      move: (x: number, y: number) => {
        measured.current = 'lamp';
        setLamp((old) => (old.x === x && old.y === y ? old : { x, y }));
      },
    }),
    [],
  );
  const shaderPack = useMemo(
    () => ({ ...WARM_CABIN_SHADER, sampling: block ? ('block' as const) : ('continuous' as const) }),
    [block],
  );
  const sliderWidth = W * blockPt(PixelRatio.get()) - 20;
  const slider = useRef({ x: 0, v: 0 });
  const slide = (e: GestureResponderEvent, begin: boolean) => {
    const n = e.nativeEvent;
    if (begin) slider.current = { x: n.pageX, v: n.locationX / sliderWidth };
    setHour(
      Math.max(
        0,
        Math.min(
          24,
          Math.round((slider.current.v + (n.pageX - slider.current.x) / sliderWidth) * 96) / 4,
        ),
      ),
    );
  };
  return (
    <View style={{ flex: 1, alignItems: 'center', paddingTop: 6 }}>
      <CanvasProbeContext.Provider value={probe}>
        <View testID="blocks-scene">
          <BlockCanvas
            ref={canvas}
            pack={PACK}
            shader={on}
            shaderPack={shaderPack}
            hour={hour}
            drag={drag}
            onBufferBuild={onBuild}
            w={W}
            h={H}
            pieces={pieces}
            texts={texts}
            onTap={(id, at) =>
              setLast(
                `tap ${id} at ${at.x},${at.y}${at.block ? ` on ${at.block} (sheet ${at.sheet})` : ''}`,
              )
            }
          />
        </View>
      </CanvasProbeContext.Provider>
      <ScrollView
        style={{ alignSelf: 'stretch' }}
        contentContainerStyle={{ padding: 10, gap: 8, alignItems: 'center' }}
      >
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Button label="Shader" active={on} onPress={() => setOn(!on)} />
          <Button label="Continuous" active={!block} onPress={() => setBlock(false)} />
          <Button label="Block" active={block} onPress={() => setBlock(true)} />
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Button label="Local time" active={hour === undefined} onPress={() => setHour(undefined)} />
          <Button label="Dusk" active={hour === 18} onPress={() => setHour(18)} />
          <Button label="Night" active={hour === 0} onPress={() => setHour(0)} />
        </View>
        <View
          accessibilityRole="adjustable"
          accessibilityLabel="Time of day"
          accessibilityValue={{ min: 0, max: 24, now: hour ?? new Date().getHours() }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) =>
            setHour((v) =>
              Math.max(
                0,
                Math.min(
                  24,
                  (v ?? new Date().getHours()) +
                    (e.nativeEvent.actionName === 'increment' ? 0.25 : -0.25),
                ),
              ),
            )
          }
          onStartShouldSetResponder={() => true}
          onResponderGrant={(e) => slide(e, true)}
          onResponderMove={(e) => slide(e, false)}
          style={{ width: sliderWidth, height: 28, justifyContent: 'center' }}
        >
          <View pointerEvents="none" style={{ height: 4, backgroundColor: '#927A73' }} />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: ((hour ?? new Date().getHours()) / 24) * (sliderWidth - 14),
              width: 14,
              height: 18,
              borderRadius: 8,
              backgroundColor: '#5E4052',
            }}
          />
        </View>
        <Text style={{ color: '#482638' }}>Drag the lamp. {last}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
          <Button
            label={s.lamp ? 'Remove lamp' : 'Add lamp'}
            onPress={() => set({ ...s, lamp: !s.lamp })}
          />
          <Button
            label="Move plant"
            onPress={() => {
              measured.current = 'plant';
              set({ ...s, plantX: s.plantX === 76 ? 88 : 76 });
            }}
          />
          <Button label="Time next drag" onPress={() => void timeDrag()} />
          <Button
            label="Redraw jar"
            onPress={() => set({ ...s, honey: s.honey === 6 ? 9 : s.honey === 9 ? 2 : 6 })}
          />
          <Button
            label={s.sticker ? 'Peel sticker' : 'Cover note'}
            onPress={() => set({ ...s, sticker: !s.sticker })}
          />
          <Button label="Confetti" onPress={() => canvas.current?.play('confetti', { x: 53, y: 44 })} />
          <Button label="Hearts" onPress={() => canvas.current?.play('hearts', { x: 84, y: 28 })} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
          {['Dusk room', 'Materials', 'Today study'].map((name) => (
            <Button key={name} label={name} active={study === name} onPress={() => setStudy(name)} />
          ))}
          {study === 'Materials' && (
            <Button label="Far hills" active={far} onPress={() => setFar(!far)} />
          )}
        </View>
      </ScrollView>
    </View>
  );
}
