import { useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, View, useWindowDimensions } from 'react-native';
import { useAnimatedReaction, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { blockPt, columnBlocks, minHitBlocks } from '../../blocks/grid';
import { useLocale, useDirection } from '../../i18n';
import type { TapValue } from '../../protocol';
import { useRoom } from '../context';
import { useSegments } from '../segments';
import { BlockCanvas, type BlockCanvasHandle } from './BlockCanvas';
import { MeasureLabel } from './MeasureLabel';
import { PageControls } from './PageControls';
import { applyScroll, canvasHeight, layoutPage, scrollAt, skinFor, type Size } from './pageLayout';
import { sceneFor } from './pageScene';
import { PageSettings } from './pageSettings';
import { formatProp, pageLabel, type Label } from './pageText';

export interface BlockPageProps {
  root: string;
  scrollTarget?: (offset: SharedValue<number> | null) => void;
  viewportHeight?: number;
  topInset?: number;
  bottomInset?: number;
  openPortal: (room?: string, page?: string) => void;
}
interface Probe {
  key: string;
  label: Label;
  width: number;
}

export default function BlockPage({ root, scrollTarget, viewportHeight, topInset = 0, bottomInset = 0, openPortal }: BlockPageProps) {
  const { store, channel, meTap } = useRoom();
  const tree = useSyncExternalStore(store.subscribeTree, store.getTree);
  const { pack, hour, zoom } = useContext(PageSettings);
  const { scale, fontScale, height } = useWindowDimensions();
  const locale = useLocale();
  const rtl = useDirection() === 'rtl';
  const format = useSegments();
  const [width, setWidth] = useState(0);
  const [metrics, setMetrics] = useState(() => new Map<string, Size>());
  const [scroll, setScroll] = useState(() => new Map<string, number>());
  const [pressed, setPressed] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const inputs = useRef(new Map<string, { focus(): void }>());
  const canvas = useRef<BlockCanvasHandle>(null);
  const previousPlay = useRef(new Map<string, unknown>());
  const B = blockPt(scale);
  const [pageY, setPageY] = useState(0);
  const column = columnBlocks(width, scale).blocks;
  const layout = useMemo(() => {
    if (!tree?.nodes.has(root) || !column) return;
    const labels = new Map<string, Label>();
    const probes = new Map<string, Probe>();
    const keys = new Set<string>();
    const getArt = (hash: string) => store.getArt(hash);
    const boxes = layoutPage(
      root,
      tree.nodes,
      column,
      minHitBlocks(scale),
      rtl,
      (n) => skinFor(n, pack, getArt),
      (n, w) => {
        const label = pageLabel(n, pack, format, locale.script, rtl, zoom);
        if (!label) return { w: 0, h: 0 };
        labels.set(n.id, label);
        if (label.photo && n.cell?.h) return { w: 0, h: 0 };
        const key = JSON.stringify([
          label.photo?.uri,
          label.text,
          label.size,
          label.family,
          label.weight,
          label.maxLines,
          w,
          locale.tag,
          rtl,
          scale,
          fontScale,
        ]);
        keys.add(key);
        const size = metrics.get(key);
        if (size) return size;
        probes.set(key, { key, label, width: w * B });
        return { w: 0, h: 0 };
      },
    );
    return { boxes, probes, keys, labels, nodes: tree.nodes, pack, B };
  }, [tree, root, column, scale, rtl, pack, format, locale, zoom, fontScale, metrics, B, store]);
  const ready = layout && layout.probes.size === 0 ? layout : undefined;
  const [settled, setSettled] = useState<typeof ready>();
  if (ready && ready !== settled) setSettled(ready);
  const page = ready ?? settled;
  const boxes = useMemo(() => page && applyScroll(page.boxes, scroll), [page, scroll]);
  const visibleHeight = viewportHeight || height;
  const visibleRows = Math.ceil(visibleHeight / B);
  const canvasRows = canvasHeight(page?.boxes[0].h ?? 0, visibleHeight, bottomInset, B);
  const scene = useMemo(
    () =>
      page && boxes &&
      sceneFor(
        boxes,
        page.nodes,
        page.pack,
        (hash) => store.getArt(hash),
        (n) => page.labels.get(n.id),
        pressed,
        focused,
        canvasRows,
      ),
    [page, boxes, store, pressed, focused, canvasRows],
  );
  // ScrollView translates the surface natively. Refresh the buffered drawing window only
  // when the first visible row crosses a half-viewport boundary.
  const offset = useSharedValue(0);
  useImperativeHandle(scrollTarget ?? null, () => offset, [offset]);
  const stride = Math.max(1, Math.ceil(visibleRows / 2));
  const [band, setBand] = useState(0);
  useAnimatedReaction(
    () => Math.floor(Math.max(0, offset.value - topInset - pageY) / (B * stride)),
    (next, previous) => {
      if (next !== previous) scheduleOnRN(setBand, next);
    },
    Platform.OS === 'web' ? [offset, topInset, pageY, B, stride] : undefined,
  );
  const viewport = useMemo(
    () =>
      scrollTarget === undefined
        ? undefined
        : {
            x: 0,
            y: Math.max(0, band - 1) * stride,
            w: column,
            h: visibleRows + 3 * stride,
          },
    [scrollTarget, band, stride, column, visibleRows],
  );
  useEffect(() => {
    if (!page || !boxes) return;
    const next = new Map<string, unknown>();
    for (const box of boxes) {
      const n = page.nodes.get(box.id)!;
      if (n.type !== 'effect') continue;
      next.set(n.id, n.props.play);
      if (
        previousPlay.current.has(n.id)
          ? previousPlay.current.get(n.id) !== n.props.play
          : n.props.play === 'appear'
      ) {
        canvas.current?.play(
          String(n.props.type),
          { x: box.x, y: box.y },
          {
            blocks:
              typeof n.props.blocks === 'string' ? n.props.blocks.split(',').map((s) => s.trim()) : undefined,
            count: n.props.count === undefined ? undefined : Number(n.props.count),
            direction: n.props.direction === undefined ? undefined : Number(n.props.direction),
          },
        );
      }
    }
    previousPlay.current = next;
  }, [page, boxes]);
  const activate = (id: string, at: TapValue) => {
    const node = store.getNode(id);
    if (!node || node.props.disabled) return;
    switch (node.type) {
      case 'me':
        meTap?.onPress();
        break;
      case 'portal':
        if (node.events?.includes('click')) channel.event(id, 'click');
        else openPortal(formatProp(node.props.room, format), formatProp(node.props.page, format));
        break;
      case 'input':
        inputs.current.get(id)?.focus();
        break;
      case 'tap-area':
        if (node.events?.includes('tap')) channel.event(id, 'tap', at);
        break;
      case 'switch':
      case 'checkbox':
        if (node.events?.includes('change'))
          channel.event(id, 'change', !(node.props.on || node.props.checked));
        break;
      default:
        if (node.events?.includes('click')) channel.event(id, 'click');
    }
  };
  return (
    <View
      style={{ alignItems: 'center' }}
      onLayout={(e) => {
        setWidth(e.nativeEvent.layout.width);
        setPageY(e.nativeEvent.layout.y);
      }}
    >
      {layout &&
        [...layout.probes.values()].map(({ key, label, width: maxWidth }) => (
          <MeasureLabel
            key={key}
            label={label}
            maxWidth={maxWidth}
            onLayout={(e) => {
              const { width: actualWidth, height: actualHeight } = e.nativeEvent.layout;
              const size = { w: Math.ceil(actualWidth / B - 1e-6), h: Math.ceil(actualHeight / B - 1e-6) };
              setMetrics((old) => {
                // Retain only labels that this layout still measures (including other pending probes).
                const next = new Map([...old].filter(([key]) => layout.keys.has(key)));
                return next.set(key, size);
              });
            }}
          />
        ))}
      {page && boxes && scene && (
        <View testID="block-page">
          <BlockCanvas
            ref={canvas}
            pack={page.pack}
            hour={hour}
            w={page.boxes[0].w}
            h={canvasRows}
            {...scene}
            viewport={viewport}
            onPressState={setPressed}
            onTap={activate}
            scrollGesture={(x, y) => {
              const b = scrollAt(boxes, x, y);
              if (!b) return;
              const max = b.scrollHeight! - b.content.h;
              const initial = Math.min(scroll.get(b.id) ?? 0, max);
              return {
                initial,
                max,
                move: (offset) => setScroll(old =>
                  (old.get(b.id) ?? 0) === offset ? old : new Map(old).set(b.id, offset),
                ),
              };
            }}
          />
          {boxes.map((b) => (
            <PageControls
              key={b.id}
              node={page.nodes.get(b.id)!}
              box={b}
              B={page.B}
              label={page.labels.get(b.id)}
              colour={page.pack.text[page.labels.get(b.id)?.colour ?? page.pack.page.text]}
              inputs={inputs}
              focus={setFocused}
              focused={focused === b.id}
              activate={activate}
            />
          ))}
        </View>
      )}
    </View>
  );
}
