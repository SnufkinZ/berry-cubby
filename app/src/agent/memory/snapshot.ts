/** Everything she remembers, read for the memory page (design_agent §4.9). Reading here counts no use. */
import { inWords, readMessages, type SessionLog } from '../log/sessionLog';
import type { MemoryPipeline } from './pipeline';
import type { MemoryStatus, MemoryStore } from './store';

export interface MemoryFact {
  text: string;
  /** When the conversation it comes from began. */
  at?: string;
  /** The messages it rests on; null once the user deleted one. */
  sources: ({ from: 'user' | 'her'; text: string; at: string } | null)[];
}

export interface MemorySnapshot {
  status: MemoryStatus;
  /** Ended conversations not consolidated yet. */
  waiting: number;
  summary: string;
  olderSummaries: string[];
  facts: MemoryFact[];
  notes: { path: string; text: string }[];
  sessions: { session: string; text: string; uses: number }[];
  diary: { day: string; text: string }[];
}

/** Her diary, newest first; `day` is YYYY-MM-DD. */
export async function readDiary(store: MemoryStore): Promise<{ day: string; text: string }[]> {
  const days = (await store.list()).flatMap((f) => /^diary\/(.+)\.md$/.exec(f.path)?.[1] ?? []);
  return Promise.all(days.sort().reverse().map(async (day) => ({ day, text: (await store.read(`diary/${day}.md`)) ?? '' })));
}

/** Lists are newest first. */
export async function readMemory(store: MemoryStore, pipeline: MemoryPipeline, log: SessionLog): Promise<MemorySnapshot> {
  const [status, waiting, summary, olderSummaries, claims, index, files, refs] = await Promise.all([
    store.status(), pipeline.waiting(), store.summary(), store.olderSummaries(), store.claims(), store.index(), store.list(), log.sessions(),
  ]);
  const under = async (dir: string) => Promise.all(files.filter((f) => f.path.startsWith(dir)).map(async ({ path }) => ({ path, text: (await store.read(path)) ?? '' })));
  const facts: MemoryFact[] = [];
  const sessions: MemorySnapshot['sessions'] = [];
  for (const ref of [...refs].reverse()) {
    const entry = Object.hasOwn(index, ref.session) ? index[ref.session] : undefined;
    if (entry) sessions.push({ session: ref.session, text: (await store.readSession(ref.session)) ?? '', uses: entry.uses });
    const mine = claims.filter((c) => c.session === ref.session);
    if (!mine.length) continue;
    const said = new Map(readMessages(await log.read(ref)).flatMap((m) => (m.from === 'system' ? [] : [[m.id, { from: m.from, text: inWords(m), at: m.at }] as const])));
    for (const c of mine) facts.push({ text: c.text, at: ref.startedAt, sources: c.messages.map((id) => said.get(id) ?? null) });
  }
  return { status, waiting, summary, olderSummaries, facts, sessions, notes: await under('notebook/'), diary: await readDiary(store) };
}
