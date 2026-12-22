/**
 * What the shared folder can do on a real phone, and how fast
 * (docs/in_process/plan_obsidian.md §9, O1). The limits of §7 are set from it.
 */
import { tokens } from '../agent/memory/chatIndex';
import type { FolderEntry, FolderSearch, SharedFolder } from '../agent/vault/sharedFolder';

export const TEST_FOLDER = 'BerryCubby speed test';
export const TEST_NOTE = 'BerryCubby write test.md';
const PER_FOLDER = 50;
const AT_ONCE = 8;
const MAX_BYTES = 1024 * 1024;
const SEARCH_MS = 8_000;

/** The kind of failure only: a message may name the user's files, and the results are made to be shared. */
export const reasonOf = (e: unknown) => {
  const { code, name } = (e ?? {}) as { code?: string; name?: string };
  return code || name || 'unknown';
};

export interface Reading {
  folders: number;
  notes: number;
  listMs: number;
  count: number;
  bad: number;
  readMs: number;
  /** The second search finds the texts in memory. */
  searches: FolderSearch[];
  best: { path: string; line: string } | null;
}

export async function checkReading(folder: SharedFolder, tree: string, word: string, now = Date.now): Promise<Reading> {
  let start = now();
  const notes: FolderEntry[] = [];
  const waiting: (string | null)[] = [null];
  let folders = 0;
  while (waiting.length) {
    for (const entry of await folder.list(tree, waiting.shift()!)) {
      if (entry.name.startsWith('.')) continue;
      if (entry.folder) {
        folders++;
        waiting.push(entry.id);
      } else if (/\.md$/i.test(entry.name)) notes.push(entry);
    }
  }
  const listMs = now() - start;
  const sample = notes.sort((a, b) => b.modified - a.modified).slice(0, 20);
  start = now();
  let bad = 0;
  for (const note of sample) await folder.readText(tree, note.id, MAX_BYTES).catch(() => bad++);
  const readMs = now() - start;
  const words = word.toLowerCase().split(/\s+/).filter(Boolean);
  const terms = tokens(word);
  const searches: FolderSearch[] = [];
  for (let i = 0; i < 2; i++) searches.push(await folder.search(tree, null, words, terms, 10, SEARCH_MS));
  const best = searches[1].hits[0];
  return { folders, notes: notes.length, listMs, count: sample.length, bad, readMs, searches, best: best ? { path: best.path, line: best.line } : null };
}

export const STEPS = ['create', 'long', 'shorter', 'taken', 'remove'] as const;
export type Step = { step: (typeof STEPS)[number]; wrong: string | null };

/** Stops at the first step that fails, but always takes its own note away. */
export async function checkWriting(folder: SharedFolder, tree: string): Promise<Step[]> {
  const done: Step[] = [];
  const step = async (name: Step['step'], run: () => Promise<string | null>) => {
    const wrong = await run().catch(reasonOf);
    done.push({ step: name, wrong });
    return !wrong;
  };
  let made: FolderEntry | null = null;
  const writes = async (text: string) => {
    await folder.writeText(tree, made!.id, text);
    const back = await folder.readText(tree, made!.id, MAX_BYTES);
    return back.text === text ? null : `${back.text.length} / ${text.length}`;
  };
  const left = async () => (await folder.list(tree, null)).filter((e) => e.name.startsWith(TEST_NOTE.slice(0, -3))).length;
  const before = await left();
  const ok =
    (await step('create', async () => {
      made = await folder.createFile(tree, null, TEST_NOTE);
      return null;
    })) &&
    (await step('long', () => writes('一篇长笔记 A long note 🫐\n'.repeat(400)))) &&
    (await step('shorter', () => writes('短 short 🫐\n')));
  if (ok) {
    await step('taken', async () => {
      const second = await folder.createFile(tree, null, TEST_NOTE).catch(reasonOf);
      if (typeof second !== 'string') {
        await folder.remove(tree, second.id);
        return 'made a second one';
      }
      if (second !== 'ERR_FOLDER_NAME') return second;
      return (await left()) === before + 1 ? null : 'left a second one';
    });
  }
  const { id } = (made ?? {}) as Partial<FolderEntry>;
  if (id) {
    await step('remove', async () => {
      await folder.remove(tree, id);
      return (await left()) === before ? null : 'still there';
    });
  }
  return done;
}

/** Fills a folder of its own, so that a small vault can show how a large one would do. Returns the time it took. */
export async function fill(folder: SharedFolder, tree: string, count: number, progress: (done: number) => void): Promise<number> {
  const start = Date.now();
  const root = await folder.createFolder(tree, null, TEST_FOLDER);
  let into = root;
  for (let i = 0; i < count; i++) {
    if (i % PER_FOLDER === 0) {
      into = await folder.createFolder(tree, root.id, `Part ${i / PER_FOLDER + 1}`);
      progress(i);
    }
    const note = await folder.createFile(tree, into.id, `Note ${i + 1}.md`);
    await folder.writeText(tree, note.id, noteText(i));
  }
  return Date.now() - start;
}

/**
 * Takes the test notes away again; null when there are none. The folder's name
 * proves nothing, so a note goes only if it is where `fill` puts one and holds
 * nothing but what `fill` wrote (or began to). Anything else stays, and so do
 * the folders that hold it.
 */
export async function clear(folder: SharedFolder, tree: string, progress: (done: number) => void): Promise<{ deleted: number; kept: number; ms: number } | null> {
  const start = Date.now();
  const root = (await folder.list(tree, null)).find((e) => e.folder && e.name === TEST_FOLDER);
  if (!root) return null;
  let deleted = 0;
  let kept = 0;
  const made = async (part: number, note: FolderEntry) => {
    const n = Number(/^Note (\d+)\.md$/.exec(note.name)?.[1]);
    if (note.folder || !n || Math.ceil(n / PER_FOLDER) !== part) return false;
    return folder.readText(tree, note.id, MAX_BYTES).then(({ text }) => noteText(n - 1).startsWith(text), () => false);
  };
  for (const inside of await folder.list(tree, root.id)) {
    const part = inside.folder ? Number(/^Part (\d+)$/.exec(inside.name)?.[1]) : 0;
    if (!part) {
      kept++;
      continue;
    }
    const notes = await folder.list(tree, inside.id);
    let stays = 0;
    for (let i = 0; i < notes.length; i += AT_ONCE) {
      const gone = await Promise.all(notes.slice(i, i + AT_ONCE).map(async (note) => (await made(part, note)) && folder.remove(tree, note.id).then(() => true, () => false)));
      stays += gone.filter((g) => !g).length;
      deleted += gone.filter(Boolean).length;
    }
    progress(deleted);
    kept += stays;
    if (!stays) await removeEmpty(folder, tree, inside.id);
  }
  if (!kept) await removeEmpty(folder, tree, root.id);
  return { deleted, kept, ms: Date.now() - start };
}

/** Something put there meanwhile keeps the folder. */
const removeEmpty = (folder: SharedFolder, tree: string, id: string) =>
  folder.remove(tree, id).catch((e: { code?: string }) => {
    if (e.code !== 'ERR_FOLDER_NOT_EMPTY') throw e;
  });

/** About 4 KB, as a longer note of one's own may be. */
function noteText(i: number): string {
  const line = `- ${i}: 今天整理了一下计划 planning the week, line`;
  return `# Note ${i + 1}\n\n${Array.from({ length: 60 }, (_, n) => `${line} ${n}`).join('\n')}\n`;
}
