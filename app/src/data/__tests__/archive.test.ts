import { ArchiveError, Archiver, fromBase64, packArchive, readArchive, toBase64, travels, type ArchiveSources, type Kept } from '../archive';

const bytes = (s: string) => new TextEncoder().encode(s);
const str = (b: Uint8Array) => new TextDecoder().decode(b);

/** A device in memory. `breakAt` makes the next call of that step throw. */
function device(database: string, kept: Kept) {
  const notes = new Map<string, string>();
  const files = new Map([['rooms.db', database]]);
  const d = { notes, files, kept: structuredClone(kept), breakAt: null as string | null, stayBroken: false, midway: new Map<string, string>(), tick: 0 };
  const step = (name: string) => {
    if (d.breakAt !== name) return;
    if (!d.stayBroken) d.breakAt = null;
    throw new Error(name);
  };
  const name = async () => notes.get('database') ?? 'rooms.db';
  const s: ArchiveSources = {
    notes: { get: async (k) => notes.get(k) ?? null, write: async (v) => { step('notes'); for (const [k, x] of Object.entries(v)) if (x === null) notes.delete(k); else notes.set(k, x); } },
    database: {
      copy: async () => bytes(files.get(await name())!),
      check: async (b) => { if (str(b) === 'broken') throw new ArchiveError('damaged'); },
      name,
      use: async (n) => { step('use'); d.midway = new Map(notes); notes.set('database', n); },
      write: async (b) => { step('write'); const n = `rooms-${++d.tick}.db`; files.set(n, str(b)); return n; },
      drop: async (n) => void files.delete(n),
    },
    kept: {
      read: async () => structuredClone(d.kept),
      async replace(next) {
        d.kept.files = {};
        step('kept');
        d.kept = structuredClone({ files: next.files, settings: next.settings });
      },
    },
    outgoing: (files) => files,
    now: () => new Date(Date.UTC(2026, 11, 21, 0, 0, d.tick++)),
  };
  return Object.assign(d, { archiver: new Archiver(s), live: async () => ({ database: files.get(await name()), ...d.kept }) });
}
const OLD: Kept = { files: { 'agent/juni/sessions.jsonl': 'old', 'agent/juni/memory/diary/2026-12-18.md': '旧日记' }, settings: { 'berrycubby.character': 'juni' } };
const NEW: Kept = { files: { 'agent/juni/sessions.jsonl': 'new', 'agent/juni/memory/notebook/人 名.md': '阿杰' }, settings: { 'berrycubby.character': 'rowan' } };

it('round-trips bytes of every length', () => {
  for (let n = 0; n < 40; n++) {
    const b = Uint8Array.from({ length: n }, (_, i) => (i * 97 + n) & 255);
    expect(toBase64(b)).toBe(Buffer.from(b).toString('base64'));
    expect([...fromBase64(toBase64(b))]).toEqual([...b]);
  }
  const big = Uint8Array.from({ length: 100_001 }, (_, i) => (i * 31) & 255);
  expect(Buffer.from(fromBase64(toBase64(big))).equals(Buffer.from(big))).toBe(true);
});

it('leaves keys, the demo and this device out of the settings', () => {
  for (const k of ['berrycubby.key.openai', 'berrycubby.file:agent/x', 'berrycubby.profile', 'berrycubby.demoLast', 'berrycubby.home', 'berrycubby.notifications.ledger', 'berrycubby.trustedAddresses', 'berrycubby.promptEdits', 'berrycubby.debug', 'other'])
    expect([k, travels(k)]).toEqual([k, false]);
  for (const k of ['berrycubby.models.azure', 'berrycubby.character', 'berrycubby.dock', 'berrycubby.notifications', 'berrycubby.languagePreference'])
    expect([k, travels(k)]).toEqual([k, true]);
});

it('refuses what it cannot trust', () => {
  const good = packArchive({ createdAt: '2026-12-21T00:00:00.000Z', database: bytes('db'), ...OLD });
  const problem = (text: string) => {
    try {
      readArchive(text);
      return 'fine';
    } catch (e) {
      return (e as ArchiveError).problem;
    }
  };
  const edited = (change: (a: Record<string, unknown>) => void) => {
    const a = JSON.parse(good) as Record<string, unknown>;
    change(a);
    return JSON.stringify(a);
  };
  expect(problem(good)).toBe('fine');
  expect(problem('hello')).toBe('not-ours');
  expect(problem('{}')).toBe('not-ours');
  expect(problem('null')).toBe('not-ours');
  expect(problem(good.slice(0, -10))).toBe('damaged');
  expect(problem(edited((a) => { a.version = 2; }))).toBe('newer');
  for (const path of ['agent/../x', '/agent/x', 'rooms.db', 'agent/a//b']) expect([path, problem(edited((a) => { a.files = { [path]: 'x' }; }))]).toEqual([path, 'damaged']);
  expect(problem(edited((a) => { a.settings = { 'berrycubby.key.openai': 'x' }; }))).toBe('damaged');
  expect(problem(edited((a) => { a.database = '!!!!'; }))).toBe('damaged');
});

it('restores an older file that carries the debug switch, without the switch', async () => {
  const older = JSON.parse(await device('new-db', NEW).archiver.export()) as { settings: Record<string, string> };
  older.settings['berrycubby.debug'] = 'on';
  const d = device('old-db', OLD);
  await d.archiver.stage(JSON.stringify(older));
  expect(await d.archiver.apply()).toBe('done');
  expect(d.kept.settings).toEqual(NEW.settings);
});

it('moves everything to another device, and can go back', async () => {
  const text = await device('new-db', NEW).archiver.export();
  const d = device('old-db', OLD);
  expect(await d.archiver.apply()).toBe('none');
  await d.archiver.stage(text);
  expect(await d.live()).toEqual({ database: 'old-db', ...OLD });
  expect(await d.archiver.apply()).toBe('done');
  expect(await d.live()).toEqual({ database: 'new-db', ...NEW });
  expect(await d.archiver.result()).toBe('done');
  expect(await d.archiver.apply()).toBe('none');

  await d.archiver.stageBack();
  expect(await d.archiver.apply()).toBe('done');
  expect(await d.live()).toEqual({ database: 'old-db', ...OLD });
  expect([...d.files.keys()]).toEqual(['rooms.db']);
  expect(await d.archiver.hasBefore()).toBe(false);
});

it.each(['write', 'kept', 'use'])('keeps the earlier data when %s fails', async (step) => {
  const d = device('old-db', OLD);
  await d.archiver.stage(await device('new-db', NEW).archiver.export());
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  d.breakAt = step;
  expect(await d.archiver.apply()).toBe('failed');
  expect(await d.live()).toEqual({ database: 'old-db', ...OLD });
  expect(await d.archiver.result()).toBe('failed');
  expect(await d.archiver.apply()).toBe('none');
  warn.mockRestore();
});

it('stopped halfway either way, starts over and still knows the way back', async () => {
  const d = device('old-db', OLD);
  /** The app closed between replacing the files and switching the database. */
  const stopHalfway = () => {
    d.notes.clear();
    d.midway.forEach((v, k) => d.notes.set(k, v));
    d.kept = { files: { 'agent/juni/sessions.jsonl': 'half' }, settings: {} };
  };
  await d.archiver.stage(await device('new-db', NEW).archiver.export());
  await d.archiver.apply();
  stopHalfway();
  expect(await d.archiver.apply()).toBe('done');
  expect(await d.live()).toEqual({ database: 'new-db', ...NEW });

  await d.archiver.stageBack();
  const files = new Map(d.files);
  await d.archiver.apply();
  files.forEach((v, k) => d.files.set(k, v)); // The spare goes only after the switch is final.
  stopHalfway();
  expect(await d.archiver.apply()).toBe('done');
  expect(await d.live()).toEqual({ database: 'old-db', ...OLD });
});

it('changes nothing for a file whose database does not open', async () => {
  const d = device('old-db', OLD);
  await expect(d.archiver.stage(packArchive({ createdAt: '2026-12-21T00:00:00.000Z', database: bytes('broken'), ...NEW }))).rejects.toMatchObject({ problem: 'damaged' });
  expect(await d.archiver.apply()).toBe('none');
});

it.each(['kept', 'use'])('keeps the restored data whole when going back fails at %s, and can try again', async (step) => {
  const d = device('old-db', OLD);
  await d.archiver.stage(await device('new-db', NEW).archiver.export());
  await d.archiver.apply();
  await d.archiver.stageBack();
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  d.breakAt = step;
  expect(await d.archiver.apply()).toBe('failed');
  expect(await d.live()).toEqual({ database: 'new-db', ...NEW });
  await d.archiver.stageBack();
  expect(await d.archiver.apply()).toBe('done');
  expect(await d.live()).toEqual({ database: 'old-db', ...OLD });
  warn.mockRestore();
});

it.each(['restore', 'back'])('does not open on half-replaced data when even putting it back fails (%s)', async (kind) => {
  const d = device('old-db', OLD);
  await d.archiver.stage(await device('new-db', NEW).archiver.export());
  if (kind === 'back') {
    await d.archiver.apply();
    await d.archiver.stageBack();
  }
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  Object.assign(d, { breakAt: 'kept', stayBroken: true });
  expect(await d.archiver.apply()).toBe('stuck');
  expect(await d.archiver.apply()).toBe('stuck');
  Object.assign(d, { breakAt: null, stayBroken: false });
  expect(await d.archiver.apply()).toBe('done');
  expect(await d.live()).toEqual(kind === 'back' ? { database: 'old-db', ...OLD } : { database: 'new-db', ...NEW });
  warn.mockRestore();
});

it('keeps only the databases someone can still come back to', async () => {
  const d = device('old-db', OLD);
  const text = await device('new-db', NEW).archiver.export();
  for (let i = 0; i < 3; i++) {
    await d.archiver.stage(text);
    expect(await d.archiver.apply()).toBe('done');
  }
  expect(d.files.size).toBe(2);
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  await d.archiver.stage(text);
  d.breakAt = 'kept';
  expect(await d.archiver.apply()).toBe('failed');
  expect(d.files.size).toBe(2);
  warn.mockRestore();
});
