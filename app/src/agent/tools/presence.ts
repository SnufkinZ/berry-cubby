/** What the shell tells her tools: where the user is, and her body. */
import type { Params } from '../../protocol';
import type { BodyPlacement, RoomBodies } from '../../shell/body';

type Here = { room: string; page: string; params: Params };

let here: Here | undefined;
let body: RoomBodies | undefined;

export function setPresence(next: { here?: Here; body: RoomBodies }) {
  here = next.here;
  body = next.body;
}

export const presence = {
  here: () => here,
  move: (room: string, to: BodyPlacement) => body?.move(room, to) ?? false,
  body(room?: string): string | undefined {
    if (!body || !room) return undefined;
    const { placement: p, pinned } = body.state(room);
    const n = (v: number) => v.toFixed(2);
    const where = 'edge' in p ? `peeking from the ${p.edge} edge at ${n(p.at)}` : `standing at ${n(p.x)},${n(p.y)}`;
    return where + (pinned ? ', pinned by the user' : '');
  },
};
