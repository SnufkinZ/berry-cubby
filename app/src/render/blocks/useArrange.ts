import { useCallback, useEffect, useRef, useState } from 'react';
import type { PatchOp } from '../../blocks/overlay';
import type { RenderNode } from '../../protocol';
import type { TreeNode } from '../../template/ast';
import { arrangeTree, beginLift, dropMoves, targetBox, type Lift, type Point, type Project } from './arrange';
import type { PageBox } from './pageLayout';

export interface ArrangePage {
  instance: string;
  stale(): void;
  read(): { version: number; tree: TreeNode } | undefined;
  move(version: number, op: PatchOp | PatchOp[]): void | Promise<void>;
}

export interface ArrangeGesture {
  lift(point: Point, piece?: string, generatedOnly?: boolean): boolean;
  move(point: Point): void;
  release(point: Point): void;
  cancel(): void;
}

export function useArrange(page: ArrangePage | undefined, root: string,
  nodes: ReadonlyMap<string, RenderNode> | undefined, boxes: PageBox[] | undefined, rtl: boolean, layout?: Project, chromeTop = 0) {
  const held = useRef<Lift | undefined>(undefined);
  /** The drop being checked; the piece stays where it was dropped until that settles. */
  const pending = useRef<symbol | undefined>(undefined);
  const [preview, setPreview] = useState<{ page: ArrangePage; lift: Lift; point: Point }>();
  const cancel = useCallback(() => {
    held.current = undefined;
    setPreview(undefined);
  }, []);
  useEffect(() => {
    held.current = undefined;
    pending.current = undefined;
  }, [page, root]);
  const gesture: ArrangeGesture | undefined = page && boxes && nodes && {
    lift(point, piece, generatedOnly) {
      if (pending.current) return false;
      const head = page.read();
      if (!head) return false;
      const tree = arrangeTree(head.tree, root, nodes, page.instance);
      const box = targetBox(boxes, point);
      const target = piece && piece !== '/backdrop' ? piece : box?.id;
      if (generatedOnly && (!target || tree.owner.get(target) === target)) return false;
      const lift = target && beginLift(tree, target, point, head.version);
      if (!lift) return false;
      held.current = lift;
      setPreview({ page, lift, point });
      return true;
    },
    move(point) {
      const lift = held.current;
      if (lift) setPreview(old => old?.point.x === point.x && old.point.y === point.y ? old : { page, lift, point });
    },
    release(point) {
      const lift = held.current;
      if (!lift) return;
      held.current = undefined;
      if (page.read()?.version !== lift.version) {
        cancel();
        page.stale();
        return;
      }
      const ops = dropMoves(lift, point, boxes, rtl, layout && { nodes, layout }, chromeTop);
      const moving = ops.length ? page.move(lift.version, ops) : undefined;
      if (!moving) {
        cancel();
        return;
      }
      const drop = Symbol();
      pending.current = drop;
      setPreview({ page, lift, point });
      const settle = () => {
        if (pending.current !== drop) return;
        pending.current = undefined;
        cancel();
      };
      moving.then(settle, settle);
    },
    cancel() {
      if (!pending.current) cancel();
    },
  };
  return { gesture, preview: preview?.page === page ? preview : undefined };
}
