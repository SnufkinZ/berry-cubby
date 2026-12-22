/**
 * The two Android canvases side by side, water moving behind a glass strip
 * (docs/in_process/plan_feel.md §0): whether the glass blurs it, and whether
 * the picture is still there after being hidden.
 */
import { BlurTargetView, BlurView } from 'expo-blur';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { PixelRatio, View } from 'react-native';

import { art1, rect, tile } from '../blocks/build';
import { blockPx } from '../blocks/grid';
import { WARM_CABIN } from '../blocks/packs/warmCabin';
import type { Art } from '../blocks/types';
import { Button, Card, Text } from '../design/components';
import { radius, space } from '../design/tokens';
import { useT } from '../i18n';
import { BlockCanvas, type CanvasPiece } from '../render/blocks/BlockCanvas';
import type { Surface } from '../render/blocks/surface';

const W = 36;
const H = 48;
const HIDDEN_MS = 1_000;

const piece = (id: string, art: Art, x: number, y: number): CanvasPiece => ({ id, hash: `trial/${id}`, art, x, y });
const PIECES = [
  piece('wall', art1(tile(W, H, 'planks:oak')), 0, 0),
  piece('rock', art1(rect(20, 40, 'stone:granite')), 8, 6),
  piece('fall', art1(rect(12, 40, 'stream:brook')), 12, 6),
];

function Side({ name, surface }: { name: string; surface: Surface }) {
  const behind = useRef<ComponentRef<typeof View>>(null);
  // The pane looks its target up once, so it comes after the target is there.
  const [ready, setReady] = useState(false);
  const B = blockPx(PixelRatio.get()) / PixelRatio.get();
  return (
    <View style={{ alignItems: 'center', gap: space.xs }}>
      <Text role="label">{name}</Text>
      <View style={{ width: W * B, height: H * B }}>
        <BlurTargetView ref={behind} onLayout={() => setReady(true)} style={{ width: W * B, height: H * B }}>
          <BlockCanvas pack={WARM_CABIN} w={W} h={H} pieces={PIECES} surface={surface} />
        </BlurTargetView>
        {ready ? (
          <BlurView blurTarget={behind} blurMethod="dimezisBlurViewSdk31Plus" intensity={40} tint="light"
            style={{ position: 'absolute', left: space.s, right: space.s, bottom: space.m, height: 48, borderRadius: radius.full, overflow: 'hidden' }} />
        ) : null}
      </View>
    </View>
  );
}

export default function SurfaceTrial() {
  const t = useT();
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!hidden) return;
    const timer = setTimeout(() => setHidden(false), HIDDEN_MS);
    return () => clearTimeout(timer);
  }, [hidden]);
  return (
    <Card padding="m" gap="s">
      <Text role="caption" color="muted">{t('shell.feel_trial_note')}</Text>
      {/* The row keeps its height, so only the pictures come and go. */}
      <View style={{ minHeight: 220 }}>
        <View testID="surface-trial" style={{ flexDirection: 'row', justifyContent: 'space-around', display: hidden ? 'none' : 'flex' }}>
          <Side name="A" surface="SurfaceView" />
          <Side name="B" surface="TextureView" />
        </View>
      </View>
      <Button tone="soft" disabled={hidden} onPress={() => setHidden(true)}>{t('shell.feel_trial_hide')}</Button>
    </Card>
  );
}
