import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { FolderPage } from '../folderPage';

const mockReleased = new Set<string>();
const mockShare = jest.fn(async (_: string) => false);
const mockPick = jest.fn(async () => ({ uri: 'content://tree/Vault/' }));
const mockFolder = {
  state: jest.fn(async (tree: string) => {
    const name = /tree\/(\w+)/.exec(tree)![1];
    const held = !mockReleased.has(name);
    return { read: held, write: held, name, identity: name };
  }),
  list: jest.fn(async () => [{ id: 'a', name: 'Move.md', folder: false, modified: 1, size: 3 }]),
  readText: jest.fn(async () => ({ text: 'abc', rev: '1' })),
  search: jest.fn(async () => ({ hits: [{ path: 'Move.md', id: 'a', modified: 1, line: 'in March' }], matched: 1, notes: 1, read: 1, tooLarge: 0, failed: 0, unlisted: 0, timeUp: false, listMs: 1, ms: 2 })),
  release: jest.fn(async (tree: string) => void mockReleased.add(/tree\/(\w+)/.exec(tree)![1])),
};
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../../agent/vault/sharedFolder', () => ({ get sharedFolder() { return mockFolder; } }));
jest.mock('../archiveFile', () => ({ pickFolder: () => mockPick() }));
jest.mock('../shareText', () => ({ shareText: (text: string) => mockShare(text) }));
jest.mock('../debugMode', () => ({ useDebugMode: () => true }));
jest.mock('../ShellProvider', () => ({ useShell: () => ({ herName: 'Juni' }) }));
jest.mock('../../i18n', () => ({ ...jest.requireActual('../../i18n'), useT: () => (key: string, values?: object) => `${key}${values ? ` ${JSON.stringify(values)}` : ''}` }));

const button = (key: string) => screen.getByRole('button', { name: key });

beforeEach(async () => {
  mockReleased.clear();
  jest.clearAllMocks();
  await AsyncStorage.clear();
});

it('picks a folder, reads it, reports a failure in words, and gives it back', async () => {
  await render(<FolderPage />);
  await fireEvent.press(button('shell.folder_pick'));
  await screen.findByText(/folder_state.*"folder":"Vault"/);
  expect(await AsyncStorage.getItem('berrycubby.folderCheck')).toBe('content://tree/Vault/');

  await fireEvent.press(button('shell.folder_read'));
  await screen.findByText(/folder_r_hit.*in March/);
  expect(screen.getAllByText(/folder_r_search/)).toHaveLength(2);

  mockFolder.list.mockRejectedValueOnce(Object.assign(new Error('Secret.md is gone'), { code: 'ERR_FOLDER_MISSING' }));
  await fireEvent.press(button('shell.folder_read'));
  await screen.findByText(/folder_failed.*ERR_FOLDER_MISSING/);
  await screen.findByText(/Secret\.md/);

  await fireEvent.press(button('shell.folder_copy'));
  const shared = mockShare.mock.calls[0][0];
  expect(shared).toMatch(/folder_r_list[^]*folder_r_search[^]*ERR_FOLDER_MISSING/);
  // Neither a note's name nor its words.
  expect(shared).not.toMatch(/Move|March|Secret/);

  await fireEvent.press(button('shell.folder_release'));
  await screen.findByText(/folder_r_release/);
  expect(mockFolder.release).toHaveBeenCalledWith('content://tree/Vault/');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'shell.folder_release' })).toBeNull());
});

it('gives the earlier folder back when another is picked, and keeps the same one', async () => {
  await render(<FolderPage />);
  await fireEvent.press(button('shell.folder_pick'));
  await screen.findByText(/"folder":"Vault"/);
  await fireEvent.press(button('shell.folder_read'));
  await screen.findByText(/folder_r_hit/);

  mockPick.mockResolvedValueOnce({ uri: 'content://tree/Vault' });
  await fireEvent.press(button('shell.folder_pick'));
  await waitFor(() => expect(mockPick).toHaveBeenCalledTimes(2));
  expect(mockFolder.release).not.toHaveBeenCalled();

  mockPick.mockResolvedValueOnce({ uri: 'content://tree/Other/' });
  await fireEvent.press(button('shell.folder_pick'));
  await screen.findByText(/"folder":"Other"/);
  expect(mockFolder.release.mock.calls).toEqual([['content://tree/Vault']]);
  // What the first folder showed goes with it.
  expect(screen.queryByText(/folder_r_/)).toBeNull();
});

it('keeps the earlier folder when it cannot be given back', async () => {
  await render(<FolderPage />);
  await fireEvent.press(button('shell.folder_pick'));
  await screen.findByText(/"folder":"Vault"/);
  mockFolder.release.mockRejectedValueOnce(new Error('no'));
  mockPick.mockResolvedValueOnce({ uri: 'content://tree/Other/' });
  await fireEvent.press(button('shell.folder_pick'));
  await screen.findByText(/folder_failed/);
  expect(await AsyncStorage.getItem('berrycubby.folderCheck')).toBe('content://tree/Vault/');
  expect(mockFolder.release).toHaveBeenLastCalledWith('content://tree/Other/');
});
