import { hop, TIMING, type Change, type PieceBox } from '../../blocks/transitions';
import { MAX_TRANSITION_MS } from '../../blocks/effects';

export interface SceneMotion {
  links: ReadonlyMap<string, string>;
  boxes: PieceBox[];
  effectOrigins?: Record<string, { x: number; y: number }>;
}

export interface Motion {
  change: Change['kind'];
  start: number;
  dx: number;
  dy: number;
  fromX: number;
  fromY: number;
  returning: boolean;
}

export function offsetAt(motion: Motion, time: number) {
  'worklet';
  const age = time - motion.start;
  const offset = hop(age / TIMING.hop, motion.dx, motion.dy);
  const end = MAX_TRANSITION_MS - TIMING.hop;
  const back = motion.returning ? Math.min(1, Math.max(0, (age - TIMING.hop) / end)) : 0;
  return { x: motion.fromX + offset.x - motion.dx * back, y: motion.fromY + offset.y - motion.dy * back };
}

/** A stationary follower borrows its nearest moving ancestor's trajectory. */
export function addFollowerMoves(changes: Change[], before: PieceBox[], after: PieceBox[], links: SceneMotion['links']) {
  const own = new Map(changes.map(change => [change.id, change]));
  const previous = new Map(before.map(box => [box.id, box]));
  const returning = new Set<string>();
  for (const box of after) {
    if (!previous.has(box.id) || own.get(box.id)?.kind === 'move') continue;
    for (let pivot = links.get(box.id); pivot !== undefined; pivot = links.get(pivot)) {
      const movement = own.get(pivot);
      if (movement?.kind !== 'move') continue;
      changes.push({ kind: 'move', id: box.id, from: box, to: {
        ...box, x: box.x + movement.to.x - movement.from.x, y: box.y + movement.to.y - movement.from.y,
      } });
      returning.add(box.id);
      break;
    }
  }
  return returning;
}
