/** Session-local body state and the mapping between room placements and screen coordinates (§4.8, §5.6). */
export type BodyPlacement = Readonly<{ edge: 'start' | 'end'; at: number } | { x: number; y: number }>;
export interface BodyState {
  readonly placement: BodyPlacement;
  readonly pinned: boolean;
  readonly movedBy: 'default' | 'her' | 'user';
}
export type BodyEvent =
  | { kind: 'dragged'; room: string; to: BodyPlacement }
  | { kind: 'pinned' | 'unpinned'; room: string };

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const normalized = (p: BodyPlacement): BodyPlacement =>
  'edge' in p ? { edge: p.edge, at: clamp(p.at) } : { x: clamp(p.x), y: clamp(p.y) };

export class RoomBodies {
  private states = new Map<string, BodyState>();
  private lastMove = new Map<string, number>();
  private listeners = new Set<() => void>();
  private events = new Set<(event: BodyEvent) => void>();

  constructor(private initial: (room: string) => BodyPlacement, private now = () => performance.now()) {}

  state(room: string): BodyState {
    let state = this.states.get(room);
    if (!state) {
      state = { placement: normalized(this.initial(room)), pinned: false, movedBy: 'default' };
      this.states.set(room, state);
    }
    return state;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  onEvent(listener: (event: BodyEvent) => void) {
    this.events.add(listener);
    return () => { this.events.delete(listener); };
  }

  private update(room: string, state: BodyState, event?: BodyEvent) {
    this.states.set(room, state);
    this.listeners.forEach((listener) => listener());
    if (event) this.events.forEach((listener) => listener(event));
  }

  move(room: string, to: BodyPlacement): boolean {
    const state = this.state(room);
    const now = this.now();
    const finite = 'edge' in to ? Number.isFinite(to.at) : Number.isFinite(to.x) && Number.isFinite(to.y);
    if (!finite || state.pinned || now - (this.lastMove.get(room) ?? -Infinity) < 10000) return false;
    this.lastMove.set(room, now);
    this.update(room, { placement: normalized(to), movedBy: 'her', pinned: false });
    return true;
  }

  drag(room: string, to: BodyPlacement) {
    if (this.state(room).pinned) return;
    const placement = normalized(to);
    this.update(room, { placement, pinned: false, movedBy: 'user' }, { kind: 'dragged', room, to: placement });
  }

  /** Put back where she stands by herself there. */
  putBack(room: string) {
    if (this.state(room).pinned) return;
    const placement = normalized(this.initial(room));
    this.update(room, { placement, pinned: false, movedBy: 'default' }, { kind: 'dragged', room, to: placement });
  }

  pin(room: string, pinned: boolean) {
    const state = this.state(room);
    if (state.pinned !== pinned) {
      this.update(room, { ...state, pinned }, { kind: pinned ? 'pinned' : 'unpinned', room });
    }
  }
}

export const STANDING = 64;
export const PEEK_WIDTH = 44;
export const PEEK_HEIGHT = 96;
export interface Band { width: number; top: number; bottom: number; rtl: boolean }
export interface Point { x: number; y: number }

export function bodyBox(p: BodyPlacement, band: Band) {
  const peeking = 'edge' in p;
  const width = peeking ? PEEK_WIDTH : STANDING;
  const height = peeking ? PEEK_HEIGHT : STANDING;
  const x = peeking ? Number(p.edge === 'end') : p.x;
  const left = (band.rtl ? 1 - x : x) * Math.max(0, band.width - width);
  const top = band.top + (peeking ? p.at : p.y) * Math.max(0, band.bottom - band.top - height);
  return { left, top, width, height };
}

/** A pointer refers to the centre of the visible box. Snap only on release. */
export function atPointer(point: Point, band: Band, snap: boolean): BodyPlacement {
  const fromLeft = point.x <= 24;
  const peek = snap && (fromLeft || point.x >= band.width - 24);
  const size = peek ? PEEK_HEIGHT : STANDING;
  const y = clamp((point.y - band.top - size / 2) / Math.max(1, band.bottom - band.top - size));
  if (peek) return { edge: fromLeft !== band.rtl ? 'start' : 'end', at: y };
  const x = clamp((point.x - size / 2) / Math.max(1, band.width - size));
  return { x: band.rtl ? 1 - x : x, y };
}

export type BodyAction = 'start' | 'end' | 'up' | 'down' | 'pin' | 'unpin';
export function stepBody(p: BodyPlacement, action: 'start' | 'end' | 'up' | 'down'): BodyPlacement {
  const height = 'edge' in p ? p.at : p.y;
  if (action === 'start' || action === 'end') return { edge: action, at: height };
  const y = clamp(height + (action === 'up' ? -0.15 : 0.15));
  return 'edge' in p ? { ...p, at: y } : { ...p, y };
}
