/**
 * Mounts a room and connects it to a logic layer (docs/ui/design_renderer.md
 * §4.5, §5.1). Until the snapshot arrives only the room's background shows.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import type { LogicLayer, Problem, RoomKind, RoomRef } from '../protocol/index.ts';
import { connectStore, type RoomChannel } from './adapter';
import { RoomContext, type RoomContextValue } from './context';
import { RoomFrame } from './layout/RoomFrame';
import { NodeView } from './registry';
import { NodeStore } from './store';

export interface RoomViewProps {
  room: RoomRef;
  kind: RoomKind;
  logic: LogicLayer;
  onProblem?: (p: Problem) => void;
  /** The page scrolls vertically (default). Off when the room is embedded in a scrolling screen. */
  scroll?: boolean;
}

/** Per-mounted-room state that outlives renders: the channel and reported problems. */
class RoomSession {
  readonly store = new NodeStore();
  private seen = new Set<string>();
  private channel: RoomChannel | null = null;
  private onProblem: ((p: Problem) => void) | undefined;

  setOnProblem(f: ((p: Problem) => void) | undefined) {
    this.onProblem = f;
  }

  setChannel(c: RoomChannel | null) {
    this.channel = c;
  }

  /** Reports each distinct problem once. */
  report = (p: Problem) => {
    const key = `${p.node ?? ''}|${p.code}|${p.detail}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.onProblem?.(p);
  };

  readonly proxy: RoomChannel = {
    event: (...a) => this.channel?.event(...a),
    input: (...a) => this.channel?.input(...a),
  };
}

export function RoomView({ room, kind, logic, onProblem, scroll = true }: RoomViewProps) {
  const [session] = useState(() => new RoomSession());
  const { store } = session;
  useEffect(() => {
    session.setOnProblem(onProblem);
  }, [session, onProblem]);

  // Reopen only when the room itself changes, not when a parent passes an equal ref.
  const roomId = room.id;
  useEffect(() => {
    const conn = logic.open({ id: roomId });
    const { channel, disconnect } = connectStore(conn, store, session.report);
    session.setChannel(channel);
    return () => {
      disconnect();
      conn.close();
      session.setChannel(null);
    };
  }, [logic, roomId, store, session]);

  const ctx = useMemo<RoomContextValue>(
    () => ({ store, kind, report: session.report, dev: __DEV__, channel: session.proxy }),
    [store, kind, session],
  );

  const root = useSyncExternalStore(store.subscribeRoot, store.getRoot);
  return (
    <RoomContext.Provider value={ctx}>
      <RoomFrame kind={kind} scroll={scroll}>
        {root ? <NodeView id={root} parentType="room" /> : null}
      </RoomFrame>
    </RoomContext.Provider>
  );
}
