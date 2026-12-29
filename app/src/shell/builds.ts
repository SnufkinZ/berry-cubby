/**
 * Her builds waiting to be seen (docs/ui/design_block_world.md §5.10.1):
 * kept by page for the app session, from the page as last shown to the
 * room's head, and the room's dock mark while any is waiting. A page her
 * change removes or leaves unlinked drops its build: it can never be shown.
 */
import { useSyncExternalStore } from 'react';

import { buildRanks, linkedPages, touchedPages } from '../blocks/herBuild';
import type { RoomUi, StructuralPatch } from '../blocks/overlay';
import { roomHistory } from './roomHistory';

interface Pending {
  patches: StructuralPatch[];
  after: Pick<RoomUi, 'pages'>;
  /** The page did not exist before her first patch here: it builds from nothing. */
  fresh: boolean;
  /** When her last patch here was committed. */
  at: number;
}

/** A page redrawn this long after her change without showing it has nothing of hers to show. */
const STALE_MS = 3000;

/** A page's build, taken when the page shows it. */
export interface TakenBuild {
  /** Each document node's place in her build. */
  ranks: Map<string, number>;
  fresh: boolean;
}

/** One page of one room, as the canvas sees its builds. */
export interface PageBuild {
  /** Her build waiting for this page, left waiting. */
  peek(): TakenBuild | undefined;
  /** Takes the waiting build; the page will have played it. */
  take(): void;
  /** The page as it was last shown this session, if it was. */
  lastShown(): readonly unknown[] | undefined;
  shown(picture: readonly unknown[]): void;
  /** Called when the user ends every build on screen at once. */
  onFinish(listener: () => void): () => void;
  /** The piece her build is at now, in window points; null when it ends. */
  focus(at: Focus | null): void;
}

/** Where on screen her build is working. */
export interface Focus {
  x: number;
  y: number;
  w: number;
  h: number;
}

const pending = new Map<string, Map<string, Pending>>();
const pictures = new Map<string, readonly unknown[]>();
const listeners = new Set<() => void>();
const finishers = new Set<() => void>();
const focusByRoom = new Map<string, Focus>();
const focusListeners = new Set<() => void>();
let marks: ReadonlySet<string> = new Set();

function changed() {
  marks = new Set([...pending].filter(([, pages]) => pages.size).map(([room]) => room));
  for (const l of [...listeners]) l();
}

roomHistory.onChange((room, entry) => {
  if (entry.kind === 'undo' || entry.kind === 'redo' || entry.kind === 'restore' || entry.kind === 'renew') {
    if (pending.delete(room)) changed();
    return;
  }
  if (entry.actor !== 'her') return;
  const change = roomHistory.herChange(room, entry.version);
  if (!change) return;
  const existed = new Set(change.before.pages.map((p) => p.name));
  const pages = entry.kind === 'create' ? change.after.pages.map((p) => p.name) : touchedPages(change.patch, change.before, change.after);
  let byPage = pending.get(room);
  if (!byPage) pending.set(room, (byPage = new Map()));
  for (const page of pages) {
    const was = byPage.get(page);
    byPage.set(page, {
      patches: [...(was?.patches ?? []), change.patch],
      after: change.after,
      fresh: was?.fresh ?? !existed.has(page),
      at: Date.now(),
    });
  }
  // A page her change removed, or left no link to, can never show its build.
  const reached = linkedPages(room, change.after);
  for (const page of [...byPage.keys()]) if (!reached.has(page)) byPage.delete(page);
  changed();
});

const key = (room: string, page: string) => `${room}\n${page}`;

export function pageBuild(room: string, page: string): PageBuild {
  return {
    peek() {
      const build = pending.get(room)?.get(page);
      return build && { ranks: buildRanks(build.patches, build.after), fresh: build.fresh };
    },
    take() {
      if (pending.get(room)?.delete(page)) changed();
    },
    lastShown: () => pictures.get(key(room, page)),
    shown(picture) {
      pictures.set(key(room, page), picture);
      const build = pending.get(room)?.get(page);
      if (build && Date.now() - build.at > STALE_MS && pending.get(room)!.delete(page)) changed();
    },
    onFinish(listener) {
      finishers.add(listener);
      return () => void finishers.delete(listener);
    },
    focus(at) {
      if (at) focusByRoom.set(room, at);
      else if (!focusByRoom.delete(room)) return;
      for (const l of [...focusListeners]) l();
    },
  };
}

/** Ends every build on screen at once: her body was dragged (§5.10.1). */
export function finishBuilds() {
  for (const f of [...finishers]) f();
}

const subscribeFocus = (l: () => void) => {
  focusListeners.add(l);
  return () => void focusListeners.delete(l);
};

/** Where her build in a room is working now, for her body to stand beside (§5.10.1). */
export function useBuildFocus(room: string): Focus | undefined {
  return useSyncExternalStore(subscribeFocus, () => focusByRoom.get(room), () => undefined);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** The rooms whose dock entry shows a mark: a page waits for her build. */
export function useBuildMarks(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => marks, () => marks);
}

/** When her last build still waiting in a room was committed, if one waits. */
export function lastBuildAt(room: string): number | undefined {
  const pages = pending.get(room);
  if (!pages?.size) return undefined;
  return Math.max(...[...pages.values()].map((p) => p.at));
}
