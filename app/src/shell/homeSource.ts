/** The shell's rooms, as the world engine takes them (docs/ui/design_world_engine.md §3, §4.1). */
import type { Art, ShaderPack, StylePack } from '../blocks/types';
import type { RoomPackage } from '../engine/types';
import { showScore } from '../music/music';
import { wallAt } from '../music/wallArt';
import { wallLight } from '../music/wallPlayback';
import type { Params } from '../protocol';
import type { RoomContextValue } from '../render/context';
import type { Rooms } from '../world/home';
import { pageBuild } from './builds';
import { ROOM_PACKAGES, WORLD } from './config';
import { logic } from './engine';
import type { PageAt } from './pagesAhead';
import { herBlueprint, roomHistory, roomSource } from './roomHistory';

/** What stands in for the art of a wall while its music plays, by room; and who opens a room: her home says so. */
export const link: {
  open: (room: string) => void; walls: Map<string, (hash: string) => Art | undefined>;
  /** Her home, which is always there, draws a page before it is opened, and knows how high one is. */
  pages: { ready: (at: PageAt) => Promise<void>; tall: (at: PageAt) => number | null } | null;
} = { open: () => undefined, walls: new Map(), pages: null };
export const rootOf = (room: string) => WORLD.rooms[room]?.pages[0] ?? 'main';

const arts = new Map<string, Art>();
/** An art by its content. Reading it from the history takes a query and a check each time, and a page asks for each of its arts many times. */
function artOf(hash: string): Art | undefined {
  let art = arts.get(hash);
  if (!art) {
    try { art = roomHistory.readArt(hash); } catch { return undefined; }
    arts.set(hash, art);
  }
  return art;
}

/** Without a page, the room's first one, which stands in her home. */
export function sourceFor(pack: StylePack, shader: ShaderPack, sub?: { page: string; params: Params }): Rooms {
  const builds = (room: string) => pageBuild(room, sub?.page ?? rootOf(room));
  return {
    pack, shader, logic,
    packageOf(room) {
      const first = Object.hasOwn(ROOM_PACKAGES, room) ? ROOM_PACKAGES[room as keyof typeof ROOM_PACKAGES] as RoomPackage : herBlueprint(room);
      if (!first) throw new Error('This room was removed');
      const pkg = roomSource.resolve(first);
      return { pkg, page: sub?.page ?? pkg.pages[0].name, params: sub?.params };
    },
    art: (_room, hash) => artOf(hash),
    instead: (room, hash) => link.walls.get(room)?.(hash),
    // A page above her home is opened by the stack.
    open: (room) => { if (!sub) link.open(room); },
    building: (room) => !!builds(room).peek(),
    taps: (room, node) => !!wallAt(room, node),
    tapped(room, node) {
      const wall = wallAt(room, node.id);
      if (wall) showScore(room, wall.score);
      return !!wall;
    },
    shown: (room, pieces) => builds(room).shown(pieces),
  };
}

/** A wall of music as a page sees it: its name, what a tap does, and its light. */
export const wallTapFor = (room: string, label: (title: string) => string): RoomContextValue['wallTap'] => (node) => {
  const wall = wallAt(room, node);
  return wall && { label: label(wall.title), onPress: () => showScore(room, wall.score), light: () => wallLight(wall) };
};
