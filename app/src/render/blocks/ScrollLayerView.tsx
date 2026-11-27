import { useCallback, useMemo, type ReactNode } from 'react';
import { View } from 'react-native';
import type { Art, ShaderPack, StylePack } from '../../blocks/types';
import type { RenderNode } from '../../protocol';
import { BlockCanvas, type BlockCanvasProps } from './BlockCanvas';
import { ScrollRegion } from './ScrollRegion';
import type { Box, PageBox } from './pageLayout';
import { sceneFor } from './pageScene';
import type { Label } from './pageText';
import type { ScrollLayer } from './scrollLayers';
import type { ReadLightness, StatusBand } from './statusBand';

interface Props {
  layer: ScrollLayer;
  nodes: ReadonlyMap<string, RenderNode>;
  labels: ReadonlyMap<string, Label>;
  getArt: (hash: string) => Art | undefined;
  pack: StylePack;
  shader?: boolean;
  shaderPack?: ShaderPack;
  hour?: number;
  B: number;
  pressed?: string;
  focused?: string;
  offsets: ReadonlyMap<string, number>;
  onRest: (id: string, row: number) => void;
  statusBand?: StatusBand;
  control: (box: PageBox) => ReactNode;
  onTap: BlockCanvasProps['onTap'];
  onPressState: BlockCanvasProps['onPressState'];
}

function Content(props: Props & { window: Box }) {
  const { window, layer, B, nodes, labels, pack, pressed, focused, getArt, statusBand } = props;
  const id = layer.region.id;
  const setSurface = useCallback((read?: ReadLightness) => statusBand?.setSurface(id, read, window.y), [statusBand, id, window.y]);
  const height = Math.max(1, Math.min(window.h, layer.region.scrollHeight! - window.y));
  const boxes = useMemo(() => layer.children.filter(b => b.y < window.y + height && b.y + b.h > window.y)
    .map(b => ({ ...b, layoutY: b.y, y: b.y - window.y,
      content: { ...b.content, y: b.content.y - window.y } })), [layer, height, window.y]);
  const scene = useMemo(() => sceneFor(boxes, nodes, pack, getArt, n => labels.get(n.id),
    pressed, focused, height, window.w), [boxes, nodes, pack, getArt, labels, pressed, focused, height, window.w]);
  return <>
    <View style={{ position: 'absolute', top: window.y * B, width: window.w * B, height: height * B }}>
      <BlockCanvas key={window.y} embedded pack={pack} hour={props.hour} w={window.w} h={height}
        shader={props.shader} shaderPack={props.shaderPack}
        onStatusSurface={statusBand ? setSurface : undefined}
        {...scene} onTap={props.onTap} onPressState={props.onPressState} />
      {boxes.map(box => props.control(scene.pressedBoxes.get(box.id) ?? box))}
    </View>
    {layer.layers.map(child => <ScrollLayerView key={child.region.id} {...props} layer={child} />)}
  </>;
}

export function ScrollLayerView(props: Props) {
  const { layer: { region }, onRest: rememberOffset, statusBand } = props;
  const onRest = useCallback((row: number) => rememberOffset(region.id, row), [rememberOffset, region.id]);
  const onVisibleRow = useCallback((row: number) => statusBand?.setOffset(region.id, row), [statusBand, region.id]);
  return <ScrollRegion box={region.content} height={region.scrollHeight!} B={props.B}
    initial={props.offsets.get(region.id) ?? 0} onRest={onRest}
    onVisibleRow={statusBand ? onVisibleRow : undefined}>
    {window => <Content {...props} window={window} />}
  </ScrollRegion>;
}
