import AsyncStorage from '@react-native-async-storage/async-storage';

import type { HerRoom } from '../../history/types';
import { ROOMS, WORLD } from '../config';
import { addToDock, arrangeDock, dockRooms, dockSlots, loadRegistry, registryRooms, restoreDock } from '../registry';

jest.mock('@react-native-async-storage/async-storage', () => {
  const data = new Map<string, string>();
  return { __esModule: true, default: { getItem: async (k: string) => data.get(k) ?? null, setItem: async (k: string, v: string) => void data.set(k, v) } };
});

const icon = { grain: 'block' as const, base: [] };
const fake = {
  rooms: [] as HerRoom[],
  listeners: [] as ((room: string) => void)[],
  herRooms: () => fake.rooms,
  existingHead: (room: string) =>
    fake.rooms.some((r) => r.room === room)
      ? { version: 1, document: { pages: [{ name: 'main', tree: { id: 'page', type: 'page' } }], arts: { 'u.p.1': icon }, script: '' } }
      : undefined,
  onRooms: (l: (room: string) => void) => fake.listeners.push(l),
  onChange: () => () => {},
};
jest.mock('../roomHistory', () => ({ roomHistory: fake }));
const changed = (rooms: HerRoom[]) => {
  fake.rooms = rooms;
  fake.listeners.forEach((l) => l(''));
};

it('joins her rooms, saves the dock, keeps home in it and drops a removed room', async () => {
  await AsyncStorage.setItem('berrycubby.dock', JSON.stringify([{ room: 'today' }, { room: 'gone' }, { room: 'me', pinnedBy: 'user' }]));
  fake.rooms = [{ room: 'garden', title: 'Garden', icon: 'u.p.1' }];
  await loadRegistry();
  expect(ROOMS.garden).toEqual({ id: 'garden', kind: 'app', title: { text: 'Garden' } });
  expect(WORLD.rooms.garden).toEqual({ pages: ['main'] });
  // A room the saved dock names that no longer exists is dropped.
  expect(dockRooms()).toEqual(['today', 'me']);
  expect(registryRooms()).toEqual(['today', 'me', 'garden']);

  expect(addToDock('garden')).toBe(true);
  expect(WORLD.dock).toEqual(['today', 'me', 'garden']);
  expect(dockSlots().at(-1)).toMatchObject({ room: 'garden', label: { text: 'Garden' }, art: icon });
  expect(JSON.parse((await AsyncStorage.getItem('berrycubby.dock'))!)).toEqual([{ room: 'today' }, { room: 'me', pinnedBy: 'user' }, { room: 'garden' }]);

  expect(arrangeDock(['garden', 'me'])).toMatchObject({ ok: false, error: expect.stringMatching(/today stays/) });
  expect(arrangeDock(['nope', 'today'])).toMatchObject({ ok: false });
  // The pinned slot keeps its place.
  expect(arrangeDock(['garden', 'today'])).toEqual({ ok: true, before: ['today', 'me', 'garden'], now: ['garden', 'me', 'today'] });
  restoreDock(['today', 'me', 'garden']);
  expect(dockRooms()).toEqual(['today', 'me', 'garden']);

  changed([]);
  expect(ROOMS.garden).toBeUndefined();
  expect(WORLD.rooms.garden).toBeUndefined();
  expect(dockRooms()).toEqual(['today', 'me']);
});
