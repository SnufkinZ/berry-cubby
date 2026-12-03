import type { CheckRequest, CheckResult } from '../checker/checker';
import type { Finding } from '../checker/findings';
import type { RoomHistory } from '../history/RoomHistory';
import type { Params } from '../protocol';
import type { ArrangePage } from '../render/blocks/useArrange';

export interface ArrangeRoom {
  history: RoomHistory;
  /** Every drop passes the checker before it is committed (docs/design_her_view.md §5.2). */
  check(r: CheckRequest): Promise<CheckResult>;
  room: string;
  page: string;
  params: Params;
  instance: string;
  failed(reason: string): void;
  /** The finding that refused a drop, or none once a drop starts. */
  refused(finding?: Finding): void;
}

export function arrangeRoom({ history, check, room, page, params, instance, failed, refused }: ArrangeRoom): ArrangePage {
  return {
    instance,
    stale: () => failed('stale'),
    read() {
      const head = history.head(room);
      const tree = head.document.pages.find(p => p.name === page)?.tree;
      return head.document.blocks && tree ? { tree, version: head.version } : undefined;
    },
    async move(base, op) {
      refused();
      try {
        const patch = { id: history.requestId(), ops: Array.isArray(op) ? op : [op] };
        const checked = await check({ room, base, patch, actor: 'user', herRoom: false, instance: { page, params } });
        if (!checked.ok) {
          const first = checked.errors[0];
          failed(first.code);
          refused(first);
          return;
        }
        // Committing at the checked base: a head that moved meanwhile is stale, never overwritten.
        const result = history.change({ room, actor: 'user', size: 'small', base, patch });
        if (!result.ok) failed(result.reason);
      } catch (e) {
        failed(e instanceof Error ? e.message : 'check failed');
        refused({ layer: 3, code: 'unverified', severity: 'error', message: 'the check failed.' });
      }
    },
  };
}
