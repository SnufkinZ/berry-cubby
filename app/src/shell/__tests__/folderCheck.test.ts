import type { FolderEntry, FolderSearch, SharedFolder } from '../../agent/vault/sharedFolder';
import { checkReading, checkWriting, clear, fill, TEST_FOLDER, TEST_NOTE } from '../folderCheck';

type Node = FolderEntry & { parent: string | null; text: string };

/** A folder in memory. `leavesRemains`, `renames` and `stuck` are what a phone's provider may do wrong. */
function memory(faults: { leavesRemains?: boolean; renames?: boolean; stuck?: string } = {}) {
  const nodes = new Map<string, Node>();
  let n = 0;
  const searched: { words: string[]; terms: string[] }[] = [];
  const make = (parent: string | null, name: string, folder: boolean): FolderEntry => {
    const taken = [...nodes.values()].some((e) => e.parent === parent && e.name === name);
    if (taken && !faults.renames) throw Object.assign(new Error('taken'), { code: 'ERR_FOLDER_NAME' });
    const node: Node = { id: `d${++n}`, name: taken ? name.replace('.md', ' (1).md') : name, folder, modified: n, size: 0, parent, text: '' };
    nodes.set(node.id, node);
    return node;
  };
  const folder: SharedFolder = {
    state: async () => ({ read: true, write: true, name: 'Vault', identity: 'x/Vault' }),
    list: async (_, parent) => [...nodes.values()].filter((e) => e.parent === parent),
    readText: async (_, id) => {
      const node = nodes.get(id);
      if (!node) throw Object.assign(new Error('gone'), { code: 'ERR_FOLDER_MISSING' });
      if (node.text === 'BAD') throw Object.assign(new Error('not text'), { code: 'ERR_FOLDER_NOT_TEXT' });
      return { text: node.text, rev: `${node.text.length}` };
    },
    writeText: async (_, id, text) => {
      const node = nodes.get(id)!;
      node.text = faults.leavesRemains ? text + node.text.slice(text.length) : text;
    },
    createFile: async (_, parent, name) => make(parent, name, false),
    createFolder: async (_, parent, name) => make(parent, name, true),
    remove: async (_, id) => {
      if ([...nodes.values()].some((e) => e.parent === id)) throw Object.assign(new Error('full'), { code: 'ERR_FOLDER_NOT_EMPTY' });
      if (faults.stuck === nodes.get(id)?.name) throw Object.assign(new Error('stuck'), { code: 'ERR_FOLDER_FAILED_IOException' });
      nodes.delete(id);
    },
    search: async (_, __, words, terms): Promise<FolderSearch> => {
      searched.push({ words, terms });
      return { hits: [{ path: 'Plans/Move.md', id: 'd9', modified: 1, line: 'the plan' }], matched: 1, notes: 2, read: 2, tooLarge: 0, failed: 0, unlisted: 0, timeUp: false, listMs: 1, ms: 3 };
    },
    release: async () => undefined,
  };
  return { folder, nodes, searched, names: () => [...nodes.values()].map((e) => e.name) };
}

it('counts notes below every folder, passes over hidden ones, and searches twice', async () => {
  const { folder, searched } = memory();
  const plans = await folder.createFolder('t', null, 'Plans');
  await folder.createFile('t', plans.id, 'Move.md');
  const bad = await folder.createFile('t', null, 'Old.MD');
  await folder.writeText('t', bad.id, 'BAD');
  await folder.createFile('t', null, 'photo.png');
  const hidden = await folder.createFolder('t', null, '.obsidian');
  await folder.createFile('t', hidden.id, 'inside.md');
  const r = await checkReading(folder, 't', '搬家 Plan');
  expect(r).toMatchObject({ folders: 1, notes: 2, count: 2, bad: 1, best: { path: 'Plans/Move.md', line: 'the plan' } });
  expect(searched).toEqual(Array(2).fill({ words: ['搬家', 'plan'], terms: ['搬', '家', 'plan'] }));
});

it('passes every writing step and leaves nothing', async () => {
  const { folder, nodes } = memory();
  expect(await checkWriting(folder, 't')).toEqual(['create', 'long', 'shorter', 'taken', 'remove'].map((step) => ({ step, wrong: null })));
  expect(nodes.size).toBe(0);
});

it('notices what a longer earlier text leaves behind, and still takes its note away', async () => {
  const { folder, nodes } = memory({ leavesRemains: true });
  const steps = await checkWriting(folder, 't');
  expect(steps.map((s) => s.step)).toEqual(['create', 'long', 'shorter', 'remove']);
  expect(steps[2].wrong).not.toBeNull();
  expect(nodes.size).toBe(0);
});

it('notices a provider that gives a taken name another ending', async () => {
  const { folder, nodes } = memory({ renames: true });
  const steps = await checkWriting(folder, 't');
  expect(steps.find((s) => s.step === 'taken')?.wrong).toBe('made a second one');
  expect(nodes.size).toBe(0);
});

it('never touches a note that was there before under its name', async () => {
  const { folder, nodes } = memory();
  const theirs = await folder.createFile('t', null, TEST_NOTE);
  await folder.writeText('t', theirs.id, 'mine');
  expect(await checkWriting(folder, 't')).toEqual([{ step: 'create', wrong: 'ERR_FOLDER_NAME' }]);
  expect(nodes.get(theirs.id)?.text).toBe('mine');
});

const quiet = () => undefined;

it('fills a folder of its own and deletes only that', async () => {
  const { folder, names } = memory();
  await folder.createFile('t', null, 'Mine.md');
  await fill(folder, 't', 60, quiet);
  expect(names()).toEqual(expect.arrayContaining([TEST_FOLDER, 'Part 2', 'Note 60.md']));
  expect(await clear(folder, 't', quiet)).toMatchObject({ deleted: 60, kept: 0 });
  expect(names()).toEqual(['Mine.md']);
  expect(await clear(folder, 't', quiet)).toBeNull();
});

it('leaves everything in the test folder that it did not write itself', async () => {
  const { folder, nodes, names } = memory();
  await fill(folder, 't', 60, quiet);
  const at = (name: string) => [...nodes.values()].find((e) => e.name === name)!;
  const put = async (parent: string, name: string, text: string) => folder.writeText('t', (await folder.createFile('t', parent, name)).id, text);
  await put(at(TEST_FOLDER).id, 'Diary.md', 'mine');
  await put(at('Part 1').id, 'Mine too.md', 'mine');
  await put(at('Part 1').id, 'Note 60.md', at('Note 60.md').text);
  at('Note 7.md').text += 'and a line of mine';
  await folder.createFolder('t', at(TEST_FOLDER).id, 'My folder');
  expect(await clear(folder, 't', quiet)).toMatchObject({ deleted: 59, kept: 5 });
  expect(names().sort()).toEqual([TEST_FOLDER, 'Diary.md', 'Mine too.md', 'My folder', 'Note 60.md', 'Note 7.md', 'Part 1'].sort());
});

it('never takes a folder of the user for its own by name', async () => {
  const { folder, names } = memory();
  const theirs = await folder.createFolder('t', null, TEST_FOLDER);
  await folder.writeText('t', (await folder.createFile('t', theirs.id, 'Mine.md')).id, 'mine');
  expect(await clear(folder, 't', quiet)).toMatchObject({ deleted: 0, kept: 1 });
  expect(names()).toEqual([TEST_FOLDER, 'Mine.md']);
});

it('takes away what an interrupted fill left, and says so when a note will not go', async () => {
  const { folder, nodes } = memory({ stuck: 'Note 2.md' });
  await fill(folder, 't', 3, quiet);
  [...nodes.values()].find((e) => e.name === 'Note 3.md')!.text = '';
  expect(await clear(folder, 't', quiet)).toMatchObject({ deleted: 2, kept: 1 });
});
