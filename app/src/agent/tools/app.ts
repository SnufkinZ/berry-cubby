/** Her building tools over the app's own rooms, records and checker. */
import { checkChange } from '../../checker/app';
import { backups, deviceStore } from '../../data/sqlite';
import { ROOM_PACKAGES, ROOMS } from '../../shell/config';
import { addToDock, arrangeDock, dockRooms, registryRooms, restoreDock } from '../../shell/registry';
import { roomHistory, roomSource } from '../../shell/roomHistory';
import { herView, look } from '../../view/app';
import type { Tool } from '../runner/agentMind';
import { appFiles } from '../log/appFiles';
import { serialized } from '../log/files';
import { dataTools } from './dataTools';
import { createDeeds } from './deeds';
import { draftStore } from './drafts';
import { manualTool, readDefinedTypes } from './manual';
import { presence } from './presence';
import { recordTools } from './recordTools';
import { roomTools } from './roomTools';
import { SCRIPTS_ON } from './scriptSwitch';

export const deeds = createDeeds(deviceStore, roomHistory, { rooms: dockRooms, restore: restoreDock });
readDefinedTypes(() => deviceStore.storedTypes());

export const buildingTools: Tool[] = [
  ...roomTools({
    rooms: () =>
      registryRooms().map((id) => ({ id, hers: ROOMS[id].kind === 'her', ...(!Object.hasOwn(ROOM_PACKAGES, id) && { built: true }) })),
    async open(room) {
      await deviceStore.prepare?.();
      if (!roomHistory.existingHead(room)) roomSource.resolve(ROOM_PACKAGES[room as keyof typeof ROOM_PACKAGES]);
    },
    history: roomHistory,
    parser: async () => ({ ...(await import('../../template/expr')), ...(await import('../../template/script')) }),
    scripts: SCRIPTS_ON,
    backup: () => backups.before(),
    check: checkChange,
    view: (r) => herView.view(r),
    look,
    here: presence.here,
    move: presence.move,
    drafts: draftStore(serialized(appFiles())),
    catalog: () => deviceStore.catalog(),
    records: (type) => deviceStore.liveRecords(type),
    dock: { rooms: dockRooms, add: addToDock, arrange: arrangeDock },
    settle: async (script) => (await import('../../shell/engine')).logic.settle(script),
  }),
  ...recordTools(deviceStore),
  ...dataTools(deviceStore, backups, roomHistory),
  manualTool,
];
