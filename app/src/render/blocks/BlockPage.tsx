import { type ComponentRef, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, View, useWindowDimensions } from 'react-native';
import { useAnimatedReaction, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { requiresSharedScene } from '../../blocks/playback';
import { blockPt, columnBlocks, minHitBlocks } from '../../blocks/grid';
import { useLocale, useDirection } from '../../i18n';
import type { ChromeInsets, TapValue } from '../../protocol';
import { useRoom } from '../context';
import { pageNodesSnapshot } from '../store';
import { useSegments } from '../segments';
import { BlockCanvas, type BlockCanvasHandle } from './BlockCanvas';
import type { CanvasBuild } from './CanvasEffects';
import { knownSize, rememberSize } from './labelSizes';
import { MeasureLabel } from './MeasureLabel';
import { PageControls } from './PageControls';
import { isBlockControl, applyScroll, canvasHeight, layoutPage, scrollAt, skinFor, type PageBox, type Size } from './pageLayout';
import { liftBoxes } from './arrange';
import { useArrange, type ArrangePage } from './useArrange';
import { ScrollLayerView } from './ScrollLayerView';
import { scrollLayers } from './scrollLayers';
import { motionLinks } from './follow';
import { sceneFor } from './pageScene';
import { speed, SpeedPlace, useArrival } from '../speed';
import { PageSettings } from './pageSettings';
import { createStatusBand, type ReadLightness } from './statusBand';
import { formatProp, labelBlocks, pageLabel, type Label } from './pageText';

export interface BlockPageProps {
  root: string;
  arrange?: ArrangePage;
  /** Its first picture has been drawn. */
  onReady?: () => void;
  scrollTarget?: (offset: SharedValue<number> | null) => void;
  viewportHeight?: number;
  topInset?: number;
  chrome?: ChromeInsets;
  statusRows?: number;
  scrollRow?: number;
  onStatusStyle?: (style: 'light' | 'dark') => void;
  bottomInset?: number;
  openPortal: (room?: string, page?: string) => void;
}
interface Probe {
  key: string;
  label: Label;
  width: number;
}

const FIRST_DRAWN_MS = 90;
let lastWidth = { window: 0, page: 0 };

export default function BlockPage({ root, arrange, onReady, scrollTarget, viewportHeight, topInset = 0, bottomInset = 0, chrome, scrollRow = 0, statusRows = 0, onStatusStyle, openPortal }: BlockPageProps) {
  const { store, channel, meTap, wallTap, wallPage, report, build: pageBuilds } = useRoom();
  const artForLayer = useMemo(() => store.getArt.bind(store), [store]);
  const getPageNodes = useMemo(() => pageNodesSnapshot(store.getTree, root), [store, root]);
  const pageNodes = useSyncExternalStore(store.subscribeTree, getPageNodes);
  const { pack, hour, zoom, shader, shaderPack } = useContext(PageSettings);
  const { scale, fontScale, height, width: windowWidth } = useWindowDimensions();
  const locale = useLocale();
  const rtl = useDirection() === 'rtl';
  const format = useSegments();
  // As wide as the last page in a window like this, until this one is laid out.
  const [width, setWidth] = useState(() => (lastWidth.window === windowWidth ? lastWidth.page : 0));
  const [metrics, setMetrics] = useState(() => new Map<string, Size>());
  const [offsets, setOffsets] = useState(() => new Map<string, number>());
  const rememberOffset = useCallback((id: string, row: number) => {
    setOffsets(old => (old.get(id) ?? 0) === row ? old : new Map(old).set(id, row));
  }, []);
  const [statusBand] = useState(createStatusBand);
  const setMainSurface = useCallback((read?: ReadLightness) => statusBand.setSurface(undefined, read), [statusBand]);
  const [pressed, setPressed] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const inputs = useRef(new Map<string, { focus(): void }>());
  const canvas = useRef<BlockCanvasHandle>(null);
  const previousPlay = useRef(new Map<string, unknown>());
  const B = blockPt(scale);
  // Every rendered node's parent as last seen, so a removed node still finds its step in her build.
  const [parents] = useState(() => new Map<string, string>());
  useMemo(() => {
    for (const [id, n] of pageNodes ?? []) for (const child of n.children ?? []) parents.set(child, id);
  }, [pageNodes, parents]);
  const pageView = useRef<ComponentRef<typeof View>>(null);
  const canvasBuild = useMemo<CanvasBuild | undefined>(() => pageBuilds && {
    ...pageBuilds,
    parentOf: (id) => parents.get(id),
    columns: (id) => !!wallTap?.(id),
    // From page blocks to the window, where her body stands.
    focus: (at) => {
      if (!at) return pageBuilds.focus(null);
      pageView.current?.measureInWindow((x, y) =>
        pageBuilds.focus({ x: x + at.x * B, y: y + at.y * B, w: at.w * B, h: at.h * B }));
    },
  }, [pageBuilds, parents, wallTap, B]);
  // While her build plays, the page's first tap ends it and does nothing else (§5.10.1).
  const [endBuild, setEndBuild] = useState<() => void>();
  const onBuilding = useCallback((finish: (() => void) | undefined) => setEndBuild(() => finish), []);
  const chromeTop = chrome?.top ?? 0;
  const [pageY, setPageY] = useState(0);
  const column = columnBlocks(width, scale).blocks;
  const layout = useMemo(() => {
    if (!pageNodes || !column) return;
    const labels = new Map<string, Label>();
    const probes = new Map<string, Probe>();
    const keys = new Set<string>();
    const getArt = (hash: string) => store.getArt(hash);
    const measured = new Map<string, Size>();
    const layoutFor = (nodes: Parameters<typeof layoutPage>[1], collect: boolean) => layoutPage(
      root,
      nodes,
      column,
      minHitBlocks(scale),
      rtl,
      (n) => skinFor(n, pack, getArt),
      (n, w) => {
        const label = pageLabel(n, pack, format, locale.script, rtl, zoom);
        if (!label) return { w: 0, h: 0 };
        if (collect) labels.set(n.id, label);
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
        // A photo may be another one at the same address, so only text is remembered.
        const size = metrics.get(key) ?? (label.photo ? undefined : knownSize(key));
        if (!collect) return size ?? measured.get(n.id) ?? { w: 0, h: 0 };
        keys.add(key);
        if (size) {
          measured.set(n.id, size);
          return size;
        }
        probes.set(key, { key, label, width: w * B });
        return { w: 0, h: 0 };
      },
      chromeTop,
    );
    const boxes = speed.time('layout', () => layoutFor(pageNodes, true));
    return { boxes, layoutFor, probes, keys, labels, nodes: pageNodes, pack, B };
  }, [pageNodes, root, column, scale, rtl, pack, format, locale, zoom, fontScale, metrics, B, store, chromeTop]);
  const ready = layout && layout.probes.size === 0 ? layout : undefined;
  const [settled, setSettled] = useState<typeof ready>();
  if (ready && ready !== settled) setSettled(ready);
  const page = ready ?? settled;
  const links = useMemo(() => page && motionLinks(root, page.nodes), [root, page]);
  useEffect(() => {
    links?.ignored.forEach(({ node, pivot }) => report({ code: 'follow_cycle', node, detail: `${node} follows ${pivot}` }));
  }, [links, report]);
  const split = useMemo(() => {
    if (!page) return;
    const full = { outer: page.boxes, layers: [] };
    if (arrange || (shader !== false && shaderPack?.pageWindow.enabled) ||
        !page.boxes.some(box => box.scrollHeight !== undefined)) return full;
    const painted = new Set<string>();
    for (const box of page.boxes) {
      const node = page.nodes.get(box.id)!;
      const art = skinFor(node, page.pack, artForLayer);
      const overlay = node.skin && node.art ? artForLayer(node.art) : undefined;
      if (node.follow || node.type === 'effect' || (art && requiresSharedScene(art)) || (overlay && requiresSharedScene(overlay))) return full;
      if (art || page.labels.has(box.id) || node.type === 'tap-area') painted.add(box.id);
    }
    return scrollLayers(page.boxes, id => painted.has(id));
  }, [page, artForLayer, arrange, shader, shaderPack]);
  const boxes = useMemo(() => split && applyScroll(split.outer, offsets), [split, offsets]);
  const { preview, gesture } = useArrange(arrange, root, page?.nodes, boxes, rtl,
    page && (nodes => applyScroll(page.layoutFor(nodes, false), offsets)), chromeTop);
  const drawn = useMemo(() => boxes && preview ? liftBoxes(boxes, preview.lift, preview.point) : boxes, [boxes, preview]);
  const visibleHeight = viewportHeight || height;
  const visibleRows = Math.ceil(visibleHeight / B);
  const canvasRows = canvasHeight(page?.boxes[0].h ?? 0, visibleHeight, bottomInset, B);
  const drawScene = useCallback(
    (visibleBoxes?: PageBox[]) =>
      page && visibleBoxes &&
      sceneFor(
        visibleBoxes,
        page.nodes,
        page.pack,
        // A playing music wall shows the page that holds the now (design_music §4.4).
        (hash) => wallPage?.(hash) ?? store.getArt(hash),
        (n) => page.labels.get(n.id),
        pressed,
        focused,
        canvasRows,
        page.boxes[0].w,
        !!arrange,
        links?.links,
      ),
    [page, store, wallPage, pressed, focused, canvasRows, arrange, links],
  );
  const scene = useMemo(() => speed.time('scene', () => {
    speed.count('scenes', 1);
    return drawScene(drawn);
  }), [drawScene, drawn]);
  useArrival(!!scene);
  const there = !!scene;
  useEffect(() => {
    if (!there || !onReady) return;
    // A new canvas shows its first picture a few frames late.
    const timer = setTimeout(onReady, FIRST_DRAWN_MS);
    return () => clearTimeout(timer);
  }, [there, onReady]);
  useEffect(() => {
    if (!pressed || !speed.on()) return;
    const press = speed.thisPress();
    const id = requestAnimationFrame(() => speed.pressShown(press));
    return () => cancelAnimationFrame(id);
  }, [pressed]);
  const place = useContext(SpeedPlace);
  useEffect(() => {
    const control = page?.boxes.find(({ id }) => {
      const node = page.nodes.get(id);
      return node && isBlockControl(node.type) && !node.props.disabled;
    })?.id;
    return speed.offerPress(place, {
      down: () => {
        setPressed(control);
        return !!control;
      },
      up: () => setPressed(undefined),
    });
  }, [place, page]);
  const drawnWidth = page?.boxes[0].w ?? 0;
  useLayoutEffect(() => {
    statusBand.setView(onStatusStyle && split ? {
      width: drawnWidth, row: scrollRow, rows: statusRows, layers: split.layers, offsets, report: onStatusStyle,
    } : undefined);
    return () => statusBand.setView();
  }, [statusBand, drawnWidth, scrollRow, statusRows, split, offsets, onStatusStyle]);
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
    if (!page || !boxes || !scene) return;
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
          scene.motion.effectOrigins[n.id],
          {
            anchor: n.id,
            blocks:
              typeof n.props.blocks === 'string' ? n.props.blocks.split(',').map((s) => s.trim()) : undefined,
            count: n.props.count === undefined ? undefined : Number(n.props.count),
            direction: n.props.direction === undefined ? undefined : Number(n.props.direction),
          },
        );
      }
    }
    previousPlay.current = next;
  }, [page, boxes, scene]);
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
        else wallTap?.(id)?.onPress();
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
  const control = (b: PageBox) => page && (
    <PageControls key={b.id} node={page.nodes.get(b.id)!} box={b} B={page.B}
      label={page.labels.get(b.id)} colour={page.pack.text[page.labels.get(b.id)?.colour ?? page.pack.page.text]}
      inputs={inputs} focus={setFocused} focused={focused === b.id} activate={activate} />
  );
  return (
    <View
      testID="block-frame"
      style={{ alignItems: 'center' }}
      onLayout={(e) => {
        const { width, y } = e.nativeEvent.layout;
        if (Platform.OS === 'web' && width === 0) return;
        setWidth(width);
        lastWidth = { window: windowWidth, page: width };
        setPageY(y);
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
              if (Platform.OS === 'web' && actualWidth === 0 && actualHeight === 0) return;
              const size = labelBlocks(actualWidth, actualHeight, B);
              if (!label.photo) rememberSize(key, size);
              setMetrics((old) => {
                // Retain only labels that this layout still measures (including other pending probes).
                const next = new Map([...old].filter(([key]) => layout.keys.has(key)));
                return next.set(key, size);
              });
            }}
          />
        ))}
      {page && boxes && scene && (
        <View testID="block-page" ref={pageView}>
          <BlockCanvas
            ref={canvas}
            pack={page.pack}
            shader={shader}
            onStatusSurface={onStatusStyle ? setMainSurface : undefined}
            shaderPack={shaderPack}
            hour={hour}
            w={page.boxes[0].w}
            h={canvasRows}
            {...scene}
            viewport={viewport}
            arrange={gesture}
            lifting={!!preview}
            onPressState={arrange ? undefined : setPressed}
            onTap={activate}
            build={canvasBuild}
            onBuilding={onBuilding}
            scrollGesture={(x, y) => {
              const b = scrollAt(boxes, x, y);
              if (!b) return;
              const max = b.scrollHeight! - b.content.h;
              const initial = Math.min(offsets.get(b.id) ?? 0, max);
              return {
                initial,
                max,
                move: row => rememberOffset(b.id, row),
              };
            }}
          />
          {boxes.filter(box => !arrange || page.nodes.get(box.id)?.type === 'me').map(box => control(scene.pressedBoxes.get(box.id) ?? box))}
          {split?.layers.map(layer => (
            <ScrollLayerView key={layer.region.id} layer={layer} pack={page.pack} hour={hour} B={B}
              shader={shader} shaderPack={shaderPack}
              nodes={page.nodes} labels={page.labels} getArt={artForLayer} pressed={pressed} focused={focused}
              offsets={offsets} onRest={rememberOffset} statusBand={onStatusStyle ? statusBand : undefined} control={control} onPressState={setPressed} onTap={activate} />
          ))}
          {endBuild && (
            <View testID="build-tap" accessible={false} onStartShouldSetResponder={() => true} onResponderRelease={endBuild}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
          )}
        </View>
      )}
    </View>
  );
}
