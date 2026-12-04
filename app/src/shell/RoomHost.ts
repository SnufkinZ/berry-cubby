/**
 * Room host (docs/ui/design_navigation.md §4.4, §5.3): one logic-layer
 * session per room, shared by all of that room's page instances. It names
 * each stack entry's page instance, sends every room the full list of its
 * open instances, keeps dock rooms open for the session, and closes other
 * rooms when their last page leaves the stack.
 */
import type { ChromeInsets, LogicLayer, NavigateRequest, PageInstance, Problem } from '../protocol/index.ts';
import { RoomSession } from '../render/session';
import { pageOf, type Entry, type World } from './navigation';

export interface HostedEntry {
  key: string;
  entry: Entry;
}

export class RoomHost {
  private sessions = new Map<string, RoomSession>();
  private instances = new Map<string, string>();
  private counters = new Map<string, number>();
  private listeners = new Set<() => void>();
  private version = 0;
  private logic: LogicLayer;
  private world: World;
  private onProblem: (room: string, p: Problem) => void;
  private onRequest: (room: string, r: NavigateRequest) => void = () => {};

  constructor(logic: LogicLayer, world: World, onProblem: (room: string, p: Problem) => void) {
    this.logic = logic;
    this.world = world;
    this.onProblem = onProblem;
  }

  /** Who decides the rooms' navigation requests. */
  setRequestHandler(f: (room: string, r: NavigateRequest) => void) {
    this.onRequest = f;
  }

  session(room: string): RoomSession | null {
    return this.sessions.get(room) ?? null;
  }

  instance(routeKey: string): string | null {
    return this.instances.get(routeKey) ?? null;
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getVersion = (): number => this.version;

  /** Brings sessions and their open page instances in line with the stack. */
  sync(stack: HostedEntry[], chromeFor?: (entry: Entry) => ChromeInsets | undefined) {
    const perRoom = new Map<string, PageInstance[]>();
    const live = new Set<string>();
    let changed = false;
    for (const { key, entry } of stack) {
      if (entry.kind !== 'room' || !this.world.rooms[entry.room]) continue;
      // A page a reload took away is not opened; the shell takes its entry off (navigation §3).
      if (entry.page !== null && !this.world.rooms[entry.room].pages.includes(entry.page)) continue;
      live.add(key);
      let inst = this.instances.get(key);
      if (!inst) {
        const n = (this.counters.get(entry.room) ?? 0) + 1;
        this.counters.set(entry.room, n);
        inst = `p${n}`;
        this.instances.set(key, inst);
        changed = true;
      }
      const list = perRoom.get(entry.room) ?? [];
      const chrome = chromeFor?.(entry);
      list.push({ instance: inst, page: pageOf(this.world, entry)!, params: entry.params, ...(chrome && { chrome }) });
      perRoom.set(entry.room, list);
    }
    for (const [room, list] of perRoom) {
      let s = this.sessions.get(room);
      if (!s) {
        s = new RoomSession();
        s.setProblemListener((p) => this.onProblem(room, p));
        s.onNavigate = (r) => this.onRequest(room, r);
        s.open(this.logic, room);
        this.sessions.set(room, s);
        changed = true;
      }
      s.setPages(list);
    }
    for (const [room, s] of [...this.sessions]) {
      if (perRoom.has(room)) continue;
      if (this.world.dock.includes(room)) s.setPages([]);
      else {
        s.close();
        this.sessions.delete(room);
        changed = true;
      }
    }
    for (const key of [...this.instances.keys()]) {
      if (!live.has(key)) {
        this.instances.delete(key);
        changed = true;
      }
    }
    if (changed) {
      this.version++;
      this.listeners.forEach((l) => l());
    }
  }

  close() {
    for (const s of this.sessions.values()) s.close();
    this.sessions.clear();
  }
}
