/**
 * Bundled shell configuration (docs/ui/design_navigation.md §4.2): the room
 * registry, her dock slots and her figure's place in each room. Bundled until
 * the data layer stores them and she edits them through structural patches.
 */
import type { IconName } from '../design/icons';
import type { RoomKind } from '../protocol/index.ts';
import { rooms as packages } from '../rooms/generated';
import type { World } from './navigation';

/** A translation key (official rooms) or her own words. */
export type Text = { key: string; vars?: 'herName' } | { text: string };

export interface FigurePosition {
  edge: 'start' | 'end';
  /** 0..1 along the band between the header row and the dock. */
  at: number;
  pinnedBy?: 'user';
}

export interface RoomEntry {
  id: string;
  kind: RoomKind;
  title?: Text;
  figure?: FigurePosition;
}

export interface DockSlot {
  room: string;
  icon: IconName;
  label: Text;
  pinnedBy?: 'user';
}

export const DEFAULT_FIGURE: FigurePosition = { edge: 'end', at: 0.6 };
/** Her slots at most; Chat is added after them. */
export const MAX_DOCK_SLOTS = 4;

export const ROOMS: Record<string, RoomEntry> = {
  today: { id: 'today', kind: 'service', title: { key: 'today.title' }, figure: { edge: 'end', at: 0.55 } },
  her: { id: 'her', kind: 'her', title: { key: 'shell.her_room', vars: 'herName' } },
};

export const DOCK: DockSlot[] = [
  { room: 'today', icon: 'sun', label: { key: 'shell.today' } },
  { room: 'her', icon: 'heart', label: { key: 'shell.her_room', vars: 'herName' } },
];

export const HOME_ROOM = 'today';

/** The room packages the logic layer may open. */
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
