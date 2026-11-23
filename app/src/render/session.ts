/**
 * A room's connection to the logic layer, independent of any mounted page
 * (docs/ui/design_navigation.md §4.4, §5.3): one node store shared by all of
 * the room's page instances, the channel for taps and typing, the list of
 * open instances, and problem reporting (each distinct problem once).
 */
import type { LogicConnection, LogicLayer, NavigateRequest, PageInstance, Problem } from '../protocol/index.ts';
import { connectStore, type RoomChannel, type RoomConnection } from './adapter';
import { NodeStore } from './store';

export class RoomSession {
  readonly store = new NodeStore();
  private seen = new Set<string>();
  private conn: LogicConnection | null = null;
  private rc: RoomConnection | null = null;
  private sentPages: string | null = null;
  onProblem: ((p: Problem) => void) | undefined;
  onNavigate: ((r: NavigateRequest) => void) | undefined;

  /** Opens the room in the logic layer. Nothing is drawn until `setPages` names the open instances. */
  open(logic: LogicLayer, roomId: string) {
    this.close();
    this.conn = logic.open({ id: roomId });
    this.rc = connectStore(this.conn, this.store, this.report, (r) => {
      if (this.onNavigate) this.onNavigate(r);
      else this.report({ code: 'nav_refused', detail: `${r.action}: navigation is not available here` });
    });
    this.sentPages = null;
  }

  /** Sends the full list of open page instances, unless it equals the last one sent. */
  setPages(open: PageInstance[]) {
    const key = JSON.stringify(open);
    if (!this.rc || key === this.sentPages) return;
    this.sentPages = key;
    this.rc.pages(open);
  }

  get isOpen(): boolean {
    return this.conn !== null;
  }

  close() {
    this.rc?.disconnect();
    this.conn?.close();
    this.rc = null;
    this.conn = null;
  }

  /** Reports each distinct problem once. */
  report = (p: Problem) => {
    const key = `${p.node ?? ''}|${p.code}|${p.detail}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.onProblem?.(p);
  };

  readonly channel: RoomChannel = {
    event: (...a) => this.rc?.channel.event(...a),
    input: (...a) => this.rc?.channel.input(...a),
  };
}
