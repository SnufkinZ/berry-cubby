import type { RoomHistory } from '../history/RoomHistory';
import type { ArrangePage } from '../render/blocks/useArrange';

export function arrangeRoom(history: RoomHistory, room: string, page: string,
  instance: string, failed: (reason: string) => void): ArrangePage {
  return {
    instance,
    stale: () => failed('stale'),
    read() {
      const head = history.head(room);
      const tree = head.document.pages.find(p => p.name === page)?.tree;
      return head.document.blocks && tree ? { tree, version: head.version } : undefined;
    },
    move(base, op) {
      const patch = { id: history.requestId(), ops: Array.isArray(op) ? op : [op] };
      // RoomHistory applies structural validation under the same write lock as the version check.
      const result = history.change({ room, actor: 'user', size: 'small', base, patch });
      if (!result.ok) failed(result.reason);
    },
  };
}
