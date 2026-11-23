/**
 * Canvas (docs/ui/design_renderer.md §5.3): 48 columns of square cells across
 * the canvas width. `x` counts from the start edge; `w` is fixed and `h` is a
 * minimum, so text wraps and a child grows downward. A control smaller than
 * 44×44 has its box enlarged (never only its touch area) and is reported.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { limits } from '../../design/tokens';
import { useDirection } from '../../i18n';
import type { Cell, NodeId, RenderNode } from '../../protocol/index.ts';
import { useNode, useRoom } from '../context';
import { CANVAS_COLUMNS, isControl } from '../vocabulary';

export interface CellBox {
  /** Distance from the start edge. */
  start: number;
  top: number;
  width: number;
  minHeight: number;
  clamped: boolean;
  enlarged: boolean;
}

/** Pure geometry, shared with tests. */
export function cellBox(cell: Cell, cellSize: number, control: boolean): CellBox {
  const x = Math.min(Math.max(0, Math.floor(cell.x)), CANVAS_COLUMNS - 1);
  const w = Math.min(Math.max(1, Math.floor(cell.w)), CANVAS_COLUMNS - x);
  const y = Math.max(0, Math.floor(cell.y));
  const h = Math.max(1, Math.floor(cell.h));
  const clamped = x !== cell.x || w !== cell.w || y !== cell.y || h !== cell.h;
  let width = w * cellSize;
  let minHeight = h * cellSize;
  let enlarged = false;
  if (control && (width < limits.minTouch || minHeight < limits.minTouch)) {
    width = Math.max(width, limits.minTouch);
    minHeight = Math.max(minHeight, limits.minTouch);
    enlarged = true;
  }
  return { start: x * cellSize, top: y * cellSize, width, minHeight, clamped, enlarged };
}

function CanvasItem({
  id,
  cellSize,
  canvasWidth,
  onHeight,
  renderChild,
}: {
  id: NodeId;
  cellSize: number;
  canvasWidth: number;
  onHeight: (id: NodeId, bottom: number) => void;
  renderChild: (id: NodeId) => ReactNode;
}) {
  const node = useNode(id);
  const { report } = useRoom();
  const rtl = useDirection() === 'rtl';
  const cell = node?.cell ?? { x: 0, y: 0, w: CANVAS_COLUMNS, h: 4 };
  const box = cellBox(cell, cellSize, isControl(node?.type ?? '', node?.events));
  useEffect(() => {
    if (!node) return;
    if (!node.cell) report({ node: id, code: 'missing_cell', detail: 'a child of <canvas> needs x, y, w and h' });
    if (box.clamped) report({ node: id, code: 'cell_out_of_range', detail: `cell ${JSON.stringify(node.cell)} was clamped into the canvas` });
    if (box.enlarged) report({ node: id, code: 'control_too_small', detail: `<${node.type}> box is smaller than 44×44; enlarged` });
  }, [node, id, box.clamped, box.enlarged, report]);
  if (!node) return null;
  // Physical position: mirrored in right-to-left so x counts from the start edge.
  const left = rtl ? canvasWidth - box.start - box.width : box.start;
  return (
    <View
      style={{ position: 'absolute', top: box.top, left, width: box.width, minHeight: box.minHeight, flexDirection: 'column' }}
      onLayout={(e) => onHeight(id, box.top + e.nativeEvent.layout.height)}
    >
      {renderChild(id)}
    </View>
  );
}

export function CanvasView({ node, rows, renderChild }: { node: RenderNode; rows?: number; renderChild: (id: NodeId) => ReactNode }) {
  const [width, setWidth] = useState(0);
  const [bottoms, setBottoms] = useState<Record<NodeId, number>>({});
  const cellSize = width / CANVAS_COLUMNS;
  const onHeight = useCallback((id: NodeId, bottom: number) => {
    setBottoms((b) => (b[id] === bottom ? b : { ...b, [id]: bottom }));
  }, []);
  const ids = node.children ?? [];
  let height = (rows ?? 0) * cellSize;
  for (const id of ids) height = Math.max(height, bottoms[id] ?? 0);
  return (
    <View
      style={{ width: '100%', height, position: 'relative' }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      testID={`canvas:${node.id}`}
    >
      {width > 0
        ? ids.map((id) => (
            <CanvasItem key={id} id={id} cellSize={cellSize} canvasWidth={width} onHeight={onHeight} renderChild={renderChild} />
          ))
        : null}
    </View>
  );
}
