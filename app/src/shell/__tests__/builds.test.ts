/** Her pending builds and the dock marks they give (design_block_world §5.10.1). */
import type { HistoryEntry } from '../../history/types';
import type { RoomUi, StructuralPatch } from '../../blocks/overlay';
import type { TreeNode } from '../../template/ast';

const mockChanges = new Map<number, { patch: StructuralPatch; before: RoomUi; after: RoomUi }>();

jest.mock('../roomHistory', () => ({
  roomHistory: {
    onChange: jest.fn(),
    herChange: (_room: string, n: number) => mockChanges.get(n),
  },
}));

// eslint-disable-next-line import/first
import { pageBuild } from '../builds';
// eslint-disable-next-line import/first
import { roomHistory } from '../roomHistory';

const emit: (room: string, entry: HistoryEntry) => void = jest.mocked(roomHistory.onChange).mock.calls[0][0];

const tree = (id: string, children: TreeNode[] = []) => ({ type: 'stack', id, props: {}, children }) as TreeNode;
const room = (script: string, scoreboard: TreeNode[]): RoomUi => ({
  pages: [{ name: 'main', tree: tree('main') }, { name: 'scoreboard', tree: tree('board', scoreboard) }],
  arts: {},
  script,
});
const herCommit = (n: number, before: RoomUi, after: RoomUi, ops: StructuralPatch['ops']) => {
  mockChanges.set(n, { patch: { id: `p${n}`, ops }, before, after });
  emit('snacks', { kind: 'change', actor: 'her', version: n } as unknown as HistoryEntry);
};

it('drops the build of a page her later change leaves no link to', () => {
  const linked = room("function open() { room.push('scoreboard',{}) }", []);
  const built = room("function open() { room.push('scoreboard',{}) }", [tree('crown')]);
  herCommit(2, linked, built, [{ op: 'add', parent: 'board', at: { last: true }, node: tree('crown') }]);
  expect(pageBuild('snacks', 'scoreboard').peek()).toBeDefined();

  const rewired = room("function open() { room.go('game-night-scoreboard',{page:'main'}) }", [tree('crown')]);
  herCommit(3, built, rewired, [{ op: 'script', script: rewired.script! }]);
  expect(pageBuild('snacks', 'scoreboard').peek()).toBeUndefined();
});
