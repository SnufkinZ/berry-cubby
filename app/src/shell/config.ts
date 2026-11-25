/**
 * Bundled shell configuration (docs/ui/design_navigation.md §4.2): the room
 * registry, dock slots and the initial placement of her body in each room.
 */
import type { IconName } from '../design/icons';
import type { RoomKind } from '../protocol/index.ts';
import { rooms as packages } from '../rooms/generated';
import type { BodyPlacement } from './body';
import type { World } from './navigation';

/** A translation key (official rooms) or her own words. */
export type Text = { key: string; vars?: 'herName' } | { text: string };

export const DEFAULT_BODY: BodyPlacement = { edge: 'end', at: 0.6 };

export interface RoomEntry {
  id: string;
  kind: RoomKind;
  title?: Text;
  body?: BodyPlacement;
}

export interface DockSlot {
  room: string;
  icon: IconName;
  label: Text;
  pinnedBy?: 'user';
}


/** Her slots at most; Chat is added after them. */
export const MAX_DOCK_SLOTS = 4;

export const ROOMS: Record<string, RoomEntry> = {
  today: { id: 'today', kind: 'service', title: { key: 'today.title' }, body: { edge: 'end', at: 0.55 } },
  me: { id: 'me', kind: 'her', title: { key: 'shell.her_room', vars: 'herName' } },
};

export const DOCK: DockSlot[] = [
  { room: 'today', icon: 'sun', label: { key: 'shell.today' } },
  { room: 'me', icon: 'heart', label: { key: 'shell.her_room', vars: 'herName' } },
];

export const HOME_ROOM = 'today';

/** First-install blueprints. Existing rooms open from their stored heads. */
export const ROOM_PACKAGES = packages;

/** What the stack rules need to know about rooms (§5.2). */
export const WORLD: World = {
  rooms: Object.fromEntries(
    Object.keys(ROOMS)
      .filter((id) => Object.hasOwn(packages, id))
      .map((id) => [id, { pages: packages[id as keyof typeof packages].pages.map((p) => p.name) }]),
  ),
  dock: DOCK.filter((s) => Object.hasOwn(packages, s.room))
    .slice(0, MAX_DOCK_SLOTS)
    .map((s) => s.room),
  home: HOME_ROOM,
};
