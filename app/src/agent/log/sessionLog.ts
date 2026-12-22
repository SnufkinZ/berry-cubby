/**
 * The session log (design_agent §4.7): one append-only JSONL file per
 * session, the single source for resume, the conversation's history and
 * (later) memory, demo and trace. Lines are never rewritten; deletions and
 * withdrawals are appended records, and every read goes through
 * `readMessages`, the one read filter.
 */
import type { Clock } from '../foundation/clock';
import { bubbleId, bubbles, type Deed, type ItemState, type NoticeCode, type Perception, type TurnEndReason, type Withdrawn } from '../mind';
import { memoryAct, type MemoryAct } from '../memory/acts';
import type { Effort, Item, Picture } from '../model/types';
import type { ConsentTarget, UndoAction } from '../tools/deeds';
import type { SentSticker, Sticker } from '../stickers/book';
import type { Files } from './files';

export type LogLine =
  | { t: 'meta'; session: string; character: string; model: string; prompts: Record<string, string>; at: string }
  /** A message perception, written before anything else happens (§6.9); or a consent, after its call ran (§4.6). */
  | { t: 'perceived'; at: string; perception: TurnPerception }
  /** A stored call that waits for the user (§4.6). */
  | { t: 'consent'; at: string; request: string; key: string; tool: string; args: string; question: string; about: Deed; target: ConsentTarget }
  | { t: 'consent-answer'; at: string; request: string; granted: boolean }
  /** Something she did that the user can take back (§4.5). */
  | { t: 'undo'; at: string; notice: string; deed: Deed; action: UndoAction }
  | { t: 'undone'; at: string; notice: string }
  /** `ms`: how long a tool took, on its output. */
  | { t: 'item'; item: Item; ms?: number }
  /** `edited`: hashes of the prompt parts the author had reworded (prompts/edits.ts). */
  | { t: 'turn-start'; turn: string; at: string; cause: string; edited?: Record<string, string> }
  | { t: 'turn-end'; turn: string; at: string; reason: TurnEndReason }
  | { t: 'usage'; turn: string; at: string; model: string; input: number; cachedInput: number; output: number; reasoning: number }
  | { t: 'withdrawn'; at: string; withdrawn: Withdrawn[] }
  | { t: 'deleted'; at: string; ids: string[] }
  /** The model got these messages (navigation §4.7). */
  | { t: 'read'; at: string; ids: string[] }
  /** She wrote down what a picture shows. */
  | { t: 'pictured'; at: string; picture: string; text: string }
  /** A sticker she sent, whole. */
  | { t: 'sticker'; at: string; turn: string; message: string; sticker: Sticker }
  /** One sampling request, for the trace (§4.9). `layers` are estimated tokens. */
  | { t: 'sample'; turn: string; at: string; ms: number; model: string; effort: Effort; layers: Record<string, number>; outcome: string }
  /** What moderation said of a message (§5.8). */
  | { t: 'crisis'; at: string; message: string; flagged: boolean }
  /** `region`: of a helpline card. */
  | { t: 'notice'; at: string; code: NoticeCode; replyTo?: string; region?: string | null }
  /** The history from here on is `items`, then later item lines (§5.4). */
  | { t: 'compaction'; at: string; items: Item[] };

export type TurnPerception = Extract<Perception, { kind: 'message' | 'consent' | 'wake' | 'greeting' }>;
export type ConsentLine = Extract<LogLine, { t: 'consent' }>;
export type UndoLine = Extract<LogLine, { t: 'undo' }>;

export interface SessionRef {
  session: string;
  path: string;
  startedAt: string;
}

/** A message as the user sees it, after the read filter. */
export type LoggedMessage =
  | { id: string; from: 'user'; text: string; at: string; context?: { room: string; page: string }; read?: true; pictures?: Picture[]; sticker?: SentSticker }
  | { id: string; from: 'her'; text: string; at: string; turn: string; message: string; index: number; sticker?: Sticker }
  | { id: string; from: 'system'; at: string; code: NoticeCode; replyTo?: string; region?: string | null; /** A later turn got through. */ over?: true }
  | { id: string; from: 'system'; at: string; act: MemoryAct }
  | { id: string; from: 'system'; at: string; consent: ConsentLine; state: ItemState }
  | { id: string; from: 'system'; at: string; undo: UndoLine; state: ItemState; restore?: boolean };

/** The turn of items a session took over from the one before: copies, shown and learned from where they were said. */
export const CARRIED = 'carried';

/** A session ends after 3 hours idle, or at the local 04:00 day boundary (§4.7). */
export const IDLE_MS = 3 * 60 * 60 * 1000;
const DAY_START_HOUR = 4;

export function sessionEnded(lastAt: number, now: number): boolean {
  if (now - lastAt >= IDLE_MS) return true;
  const day = (ms: number) => {
    const d = new Date(ms - DAY_START_HOUR * 60 * 60 * 1000);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  };
  return day(lastAt) !== day(now);
}

export class SessionLog {
  /** Malformed lines skipped while reading; shown in the trace later (§7). */
  skipped = 0;

  constructor(
    private readonly files: Files,
    /** e.g. `agent/juni`: one directory per character profile (§5.7). */
    private readonly dir: string,
    private readonly clock: Clock,
  ) {}

  private get indexPath() {
    return `${this.dir}/sessions.jsonl`;
  }

  async sessions(): Promise<SessionRef[]> {
    return this.parse<SessionRef>(await this.files.read(this.indexPath));
  }

  async open(meta: Extract<LogLine, { t: 'meta' }>): Promise<SessionRef> {
    const d = new Date(Date.parse(meta.at));
    const pad = (n: number) => String(n).padStart(2, '0');
    const ref: SessionRef = {
      session: meta.session,
      path: `${this.dir}/sessions/${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${meta.session}.jsonl`,
      startedAt: meta.at,
    };
    await this.files.append(ref.path, JSON.stringify(meta) + '\n');
    await this.files.append(this.indexPath, JSON.stringify(ref) + '\n');
    return ref;
  }

  append(ref: SessionRef, ...lines: LogLine[]): Promise<void> {
    return this.files.append(ref.path, lines.map((line) => JSON.stringify(line) + '\n').join(''));
  }

  async read(ref: SessionRef): Promise<LogLine[]> {
    return this.parse<LogLine>(await this.files.read(ref.path));
  }

  now(): string {
    return new Date(this.clock.now()).toISOString();
  }

  private parse<T>(text: string | null): T[] {
    if (!text) return [];
    const out: T[] = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as T);
      } catch {
        this.skipped++;
      }
    }
    return out;
  }
}

/** The time of a line, for idle checks. A deletion or a late answer is not activity in the session. */
export function lineAt(line: LogLine): string | undefined {
  if (line.t === 'deleted' || line.t === 'consent-answer' || line.t === 'undone' || line.t === 'crisis') return undefined;
  return line.t === 'item' ? line.item.meta.at : 'at' in line ? line.at : undefined;
}

/**
 * The one read filter (§4.7): the messages of a session as the user sees
 * them, with deleted messages and withdrawn bubbles left out.
 */
export function readMessages(lines: LogLine[]): LoggedMessage[] {
  const deleted = new Set<string>();
  const withdrawnFrom = new Map<string, number>();
  for (const line of lines) {
    if (line.t === 'deleted') line.ids.forEach((id) => deleted.add(id));
    if (line.t === 'withdrawn') {
      for (const w of line.withdrawn) withdrawnFrom.set(w.message, Math.min(w.from, withdrawnFrom.get(w.message) ?? Infinity));
    }
  }
  const answers = new Map(lines.flatMap((l) => (l.t === 'consent-answer' ? [[l.request, l.granted] as const] : [])));
  const read = new Set(lines.flatMap((l) => (l.t === 'read' ? l.ids : [])));
  const notes = pictureNotes(lines);
  const undone = new Set(lines.flatMap((l) => (l.t === 'undone' ? [l.notice] : [])));
  const worked = new Set(lines.flatMap((l) => (l.t === 'item' && l.item.type === 'tool-output' && l.item.ok ? [l.item.call] : [])));
  const out: LoggedMessage[] = [];
  /** Items of a turn come under what she said in it. */
  let held: LoggedMessage[] = [];
  /** How much of `out` was there when the running turn began. */
  let before = 0;
  for (const line of lines) {
    if (line.t === 'turn-start') before = out.length;
    // She may have answered with silence, so what she said does not tell.
    if (line.t === 'turn-end' && line.reason !== 'failed') out.forEach((m, i) => { if (i < before && 'code' in m) m.over = true; });
    if (line.t === 'consent') {
      const granted = answers.get(line.request);
      held.push({ id: line.request, from: 'system', at: line.at, consent: line, state: granted === undefined ? 'open' : granted ? 'allowed' : 'declined' });
    } else if (line.t === 'undo') {
      held.push({ id: line.notice, from: 'system', at: line.at, undo: line, state: undone.has(line.notice) ? 'undone' : 'open' });
    } else if (line.t === 'turn-end') {
      out.push(...held);
      held = [];
    } else if (line.t === 'perceived') {
      const p = line.perception;
      if (p.kind !== 'message') continue;
      if (!deleted.has(p.id)) out.push({ id: p.id, from: 'user', text: p.text, at: p.at, context: p.context, ...(read.has(p.id) && { read: true as const }), ...(p.pictures && { pictures: noted(p.pictures, notes) }), ...(p.sticker && { sticker: p.sticker }) });
    } else if (line.t === 'sticker') {
      const { message, turn, at, sticker } = line;
      const id = bubbleId(message, 0);
      if (!withdrawnFrom.has(message) && !deleted.has(id) && !deleted.has(message)) out.push({ id, from: 'her', text: '', at, turn, message, index: 0, sticker });
    } else if (line.t === 'item' && line.item.type === 'tool-call') {
      const act = worked.has(line.item.call) ? memoryAct(line.item.name, line.item.args) : undefined;
      if (act) held.push({ id: memoryActId(line.item), from: 'system', at: line.item.meta.at, act });
    } else if (line.t === 'item' && line.item.type === 'message' && line.item.role === 'assistant' && line.item.meta.message && line.item.meta.turn !== CARRIED) {
      const { message, turn, at } = line.item.meta;
      const cut = withdrawnFrom.get(message) ?? Infinity;
      bubbles(line.item.text).forEach((text, index) => {
        const id = bubbleId(message, index);
        if (index < cut && !deleted.has(id) && !deleted.has(message)) out.push({ id, from: 'her', text, at, turn, message, index });
      });
    } else if (line.t === 'notice' && !(line.replyTo && deleted.has(line.replyTo))) {
      out.push({ id: `notice:${line.at}:${line.code}`, from: 'system', at: line.at, code: line.code, replyTo: line.replyTo, region: line.region });
    }
  }
  return placeHelplines([...out, ...held]);
}

export const memoryActId = (call: Extract<Item, { type: 'tool-call' }>) => `memory:${call.meta.turn}:${call.call}`;

const pictureNotes = (lines: LogLine[]) => new Map(lines.flatMap((l) => (l.t === 'pictured' ? [[l.picture, l.text] as const] : [])));
const noted = (pictures: Picture[], notes: ReadonlyMap<string, string>): Picture[] =>
  pictures.map((p) => (p.id && notes.has(p.id) ? { ...p, note: notes.get(p.id) } : p));

export type Said = Extract<LoggedMessage, { from: 'user' | 'her' }>;
export const isSaid = (m: LoggedMessage): m is Said => m.from !== 'system';

/** A message in words, for her search and her memory: what was sent besides words is named. */
export function inWords(m: Said): string {
  const more = m.from === 'user' ? (m.pictures ?? []).map((p) => `[picture ${p.id}${p.note ? `: ${p.note}` : ''}]`) : [];
  if (m.sticker) more.push(`[sticker: ${m.sticker.name}]`);
  return [m.text, ...more].filter(Boolean).join(' ');
}

/** A helpline card sits under its message and its answer, however late it came (§5.8). */
export function helplinePlace(list: { id: string; from: string }[], replyTo: string | undefined): number {
  const at = list.findIndex((m) => m.id === replyTo);
  const next = at < 0 ? -1 : list.findIndex((m, i) => i > at && m.from === 'user');
  return next < 0 ? list.length : next;
}

function placeHelplines(messages: LoggedMessage[]): LoggedMessage[] {
  const isCard = (m: LoggedMessage) => m.from === 'system' && 'code' in m && m.code === 'helpline';
  const out = messages.filter((m) => !isCard(m));
  for (const m of messages) if (m.from === 'system' && 'code' in m && isCard(m)) out.splice(helplinePlace(out, m.replyTo), 0, m);
  return out;
}

/**
 * The model history of a session: the last compaction's items, then the
 * item lines after it, with deleted messages left out (§4.7). With
 * `ignoreCompaction`, every item line is returned, for compacting again
 * after a deletion.
 */
export function readHistory(lines: LogLine[], options: { ignoreCompaction?: boolean } = {}): Item[] {
  const deleted = new Set(lines.flatMap((line) => (line.t === 'deleted' ? line.ids : [])));
  let start = 0;
  let history: Item[] = [];
  if (!options.ignoreCompaction) {
    const last = lines.map((line) => line.t).lastIndexOf('compaction');
    if (last >= 0) {
      history = [...(lines[last] as Extract<LogLine, { t: 'compaction' }>).items];
      start = last + 1;
    }
  }
  for (const line of lines.slice(start)) if (line.t === 'item') history.push(line.item);
  const notes = pictureNotes(lines);
  const gone = deletedPictures(lines, deleted);
  return history.flatMap((item): Item[] => {
    if (item.type === 'tool-call') return [withoutNote(item, gone)];
    if (item.type !== 'message') return [item];
    const ids = saidIds(item);
    const kept = ids.filter((id) => !isGone(id, deleted));
    if (ids.length && !kept.length) return [];
    if (kept.length < ids.length) return [{ ...item, text: bubbles(item.text).filter((_, n) => !isGone(ids[n], deleted)).join('\n\n'), meta: { ...item.meta, bubbles: kept } }];
    return [item.pictures ? { ...item, pictures: noted(item.pictures, notes) } : item];
  });
}

/** The ids the user may delete an item by: the message, or each bubble of hers. */
function saidIds(item: Extract<Item, { type: 'message' }>): string[] {
  const { perception, message, bubbles: ids } = item.meta;
  if (item.role === 'user') return perception ?? message ? [(perception ?? message)!] : [];
  if (!message) return [];
  if (ids) return ids;
  // Carried over before `bubbles` was kept: named by its first bubble.
  const [base, first = '0'] = message.split('#');
  return bubbles(item.text).map((_, n) => bubbleId(base, Number(first) + n));
}

const isGone = (id: string, deleted: ReadonlySet<string>) => deleted.has(id) || deleted.has(id.split('#')[0]);

const itemsOf = (lines: LogLine[]) => lines.flatMap((l) => (l.t === 'item' ? [l.item] : l.t === 'compaction' ? l.items : []));

/** Whether a copy of one of these messages stands in the session, not deleted yet. */
export function repeats(lines: LogLine[], id: string): boolean {
  const deleted = new Set(lines.flatMap((l) => (l.t === 'deleted' ? l.ids : [])));
  return !isGone(id, deleted) && itemsOf(lines).some((i) => i.type === 'message' && saidIds(i).includes(id));
}

/** The pictures of deleted messages. */
export function deletedPictures(lines: LogLine[], deleted: ReadonlySet<string> = new Set(lines.flatMap((l) => (l.t === 'deleted' ? l.ids : [])))): Set<string> {
  if (!deleted.size) return new Set();
  const sent = lines.flatMap((l) => (l.t === 'perceived' && l.perception.kind === 'message' && deleted.has(l.perception.id) ? l.perception.pictures ?? [] : []));
  const copied = itemsOf(lines).flatMap((i) => (i.type === 'message' && i.pictures && saidIds(i).some((id) => deleted.has(id)) ? i.pictures : []));
  return new Set([...sent, ...copied].flatMap((p) => (p.id ? [p.id] : [])));
}

/** Her note of a deleted picture says what was in it. */
export function withoutNote(call: Extract<Item, { type: 'tool-call' }>, gone: ReadonlySet<string>): Extract<Item, { type: 'tool-call' }> {
  const picture = call.name === 'picture.note' ? [...gone].find((id) => call.args.includes(id)) : undefined;
  return picture ? { ...call, args: JSON.stringify({ picture, text: GONE }) } : call;
}

const GONE = '-';

/**
 * Her files with the words of deleted messages taken out, for a copy that
 * leaves the device: the log itself is never rewritten (§4.7). A deleted
 * message may be repeated in a later session, a compaction or a search
 * result. Records keep their places, so the copy reads as the log does.
 */
export function withoutDeleted(files: Record<string, string>): Record<string, string> {
  const parsed = new Map<string, unknown[]>();
  const byCharacter = new Map<string, { ids: Set<string>; words: Set<string>; pictures: Set<string> }>();
  for (const [path, text] of Object.entries(files)) {
    const who = /^agent\/([^/]+)\/sessions\/.+\.jsonl$/.exec(path)?.[1];
    if (!who) continue;
    const lines = text.split('\n').flatMap((line) => {
      try {
        return line.trim() ? [JSON.parse(line) as LogLine] : [];
      } catch {
        return []; // Unreadable to the app as well.
      }
    });
    parsed.set(path, lines);
    const gone = byCharacter.get(who) ?? { ids: new Set(), words: new Set(), pictures: new Set() };
    byCharacter.set(who, gone);
    const here = new Set(lines.flatMap((l) => (l.t === 'deleted' ? l.ids : [])));
    here.forEach((id) => gone.ids.add(id));
    deletedPictures(lines, here).forEach((id) => gone.pictures.add(id));
    const shown = readMessages(lines.filter((l) => l.t !== 'deleted'));
    // A word or two may be anyone's; only something longer is looked for elsewhere.
    for (const m of shown) if (m.from !== 'system' && here.has(m.id) && m.text.length >= 4) gone.words.add(m.text);
  }
  const out = { ...files };
  for (const [path, lines] of parsed) {
    const { ids, words, pictures } = byCharacter.get(path.split('/')[1])!;
    if (!ids.size) continue;
    const quoted = (text: string) => [...words].reduce((t, w) => t.split(w).join(GONE), text);
    const item = (i: Item): Item => {
      if (i.type === 'tool-call') return withoutNote(i, pictures);
      if (i.type === 'tool-output') return { ...i, output: quoted(i.output) };
      if (i.type !== 'message') return i;
      const said = saidIds(i);
      if (!said.some((id) => isGone(id, ids))) return i;
      if (i.role === 'user') return { ...i, text: GONE, ...(i.pictures && { pictures: i.pictures.map(({ note: _, ...p }) => p) }) };
      return { ...i, text: bubbles(i.text).map((b, n) => (isGone(said[n], ids) ? GONE : b)).join('\n\n') };
    };
    out[path] = (lines as LogLine[]).map((line): LogLine => {
      if (line.t === 'item') return { ...line, item: item(line.item) };
      if (line.t === 'compaction') return { ...line, items: line.items.map(item) };
      if (line.t === 'pictured' && pictures.has(line.picture)) return { ...line, text: GONE };
      if (line.t === 'perceived' && line.perception.kind === 'message' && ids.has(line.perception.id)) {
        const { sticker: _, ...rest } = line.perception;
        return { ...line, perception: { ...rest, text: GONE } };
      }
      if (line.t === 'sticker' && isGone(bubbleId(line.message, 0), ids)) return { ...line, sticker: { name: GONE, art: { grain: 'block', base: [] } } };
      return line;
    }).map((line) => JSON.stringify(line) + '\n').join('');
  }
  return out;
}

/** Whether the session has been compacted. */
export function hasCompaction(lines: LogLine[]): boolean {
  return lines.some((line) => line.t === 'compaction');
}

/** Whether the session's last turn started and never ended (an interrupted run, §5.3). */
export function unfinishedTurn(lines: LogLine[]): string | null {
  let open: string | null = null;
  for (const line of lines) {
    if (line.t === 'turn-start') open = line.turn;
    if (line.t === 'turn-end' && line.turn === open) open = null;
  }
  return open;
}

/** Perceptions logged but never taken into a turn (no user item carries their id). */
export function untakenMessages(lines: LogLine[]): TurnPerception[] {
  const taken = new Set(lines.flatMap((line) => (line.t === 'item' && line.item.meta.perception ? [line.item.meta.perception] : [])));
  return lines.flatMap((line) => (line.t === 'perceived' && !taken.has(perceptionId(line.perception)) ? [line.perception] : []));
}

/** Messages in her history that no request has carried yet: every one since she last spoke that is not marked read. */
export function unreadMessages(lines: LogLine[]): string[] {
  const untaken = new Set(untakenMessages(lines).map(perceptionId));
  const shown = readMessages(lines);
  return shown.slice(shown.findLastIndex((m) => m.from === 'her') + 1).flatMap((m) => (m.from === 'user' && !m.read && !untaken.has(m.id) ? [m.id] : []));
}

export interface Failure {
  code: NoticeCode;
  at: string;
}

/** The last failure, if nothing was given to her since: she does not know of it (§4.7). */
export function untoldFailure(lines: LogLine[]): Failure | null {
  let failure: Failure | null = null;
  for (const line of lines) {
    if (line.t === 'notice' && line.code !== 'helpline') failure = { code: line.code, at: line.at };
    if (line.t === 'item' && line.item.type === 'message' && line.item.role === 'user') failure = null;
  }
  return failure;
}

export const perceptionId = (p: TurnPerception) => (p.kind === 'consent' ? p.request : p.kind === 'wake' ? `wake:${p.wake}` : p.id);

/** A turn she started herself: it may end without a word, and its failures stay quiet. */
export const selfStarted = (perception: string | undefined) => !!perception && /^(wake|greeting):/.test(perception);

/** Granted consents whose outcome never reached her: the app closed while the call ran (§4.6). */
export function unfinishedConsents(lines: LogLine[], perceived: ReadonlySet<string>): ConsentLine[] {
  const granted = new Set(lines.flatMap((l) => (l.t === 'consent-answer' && l.granted ? [l.request] : [])));
  return lines.flatMap((l) => (l.t === 'consent' && granted.has(l.request) && !perceived.has(l.request) ? [l] : []));
}

/** When the user last wrote in these lines. */
export function lastMessageAt(lines: LogLine[]): number | undefined {
  const last = lines.findLast((l) => l.t === 'perceived' && l.perception.kind === 'message');
  return last?.t === 'perceived' ? Date.parse(last.at) : undefined;
}

/** Whether the turn has taken a message of the user's (§4.5). */
export function messageTurn(lines: LogLine[], turn: string | null): boolean {
  return lines.some((l) => l.t === 'item' && l.item.type === 'message' && l.item.meta.turn === turn && l.item.meta.source === 'user');
}
