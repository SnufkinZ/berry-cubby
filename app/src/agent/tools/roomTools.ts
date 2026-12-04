/** Her room and body tools (design_agent §4.5, her_view §5.1). */
import type { CheckRequest, CheckResult } from '../../checker/checker';
import { findingLines } from '../../checker/findings';
import { applyOverlay, type PatchOp } from '../../blocks/overlay';
import type { RoomDocument } from '../../history/types';
import { Catalog, type Catalog as CatalogType } from '../../data/catalog';
import type { StoredRecord } from '../../data/store';
import type { RoomHistory } from '../../history/RoomHistory';
import type { Params } from '../../protocol';
import type { BodyPlacement } from '../../shell/body';
import { VIEW_PARTS, ViewError, type ViewRequest } from '../../view/herView';
import { MAX_ACTS, MAX_MOMENTS, type Look, type LookRequest } from '../../view/look';
import type { Tool, ToolContext, ToolResult } from '../runner/agentMind';
import { DataError } from '../../data/schema';
import { joinOps, renamed, type DraftStore } from './drafts';
import { readOps, type ExprParser, type OpsResult } from './patchOps';
import { tryConverts } from './convert';
import type { Convert } from './typeOps';

export interface RoomToolDeps {
  /** The installed rooms, and whether each is her own. */
  rooms(): { id: string; hers: boolean }[];
  /** Installs a room nobody has opened yet. */
  open(room: string): Promise<void>;
  history: RoomHistory;
  parser(): Promise<ExprParser>;
  /** Whether she may write code here. */
  scripts: boolean;
  /** Copies the data before she changes code or structures; false when no copy could be made. */
  backup?(): Promise<unknown>;
  check(r: CheckRequest): Promise<CheckResult>;
  view(r: ViewRequest): Promise<string>;
  look(r: LookRequest): Promise<Look>;
  /** The page the user is on. */
  here(): { room: string; page: string; params: Params } | undefined;
  move(room: string, to: BodyPlacement): boolean;
  drafts: DraftStore;
  /** The store's types (data layer §4.1.1). */
  catalog?(): CatalogType;
  /** The live records of a type, and the sandbox her convert functions run in. */
  records?(typeId: string): StoredRecord[];
  settle?(script: string): Promise<{ ok: true; state: Record<string, unknown> } | { ok: false; detail: string }>;
}

/** The room with a patch on it, or nothing when it does not fit. */
function applied(before: RoomDocument, { id, ops }: { id: string; ops: PatchOp[] }): RoomDocument | undefined {
  const { tree, results: [result] } = applyOverlay(before, [{ id, ops }]);
  return result.ok ? tree : undefined;
}

const MAX_FAILURES = 3;
const number = { type: 'number' };
const closed = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export function roomTools(d: RoomToolDeps): Tool[] {
  /** Failed changes in the current turn, by room. */
  let failures = { turn: '', rooms: new Map<string, number>() };

  const unknownRoom = (room: string): ToolResult | undefined =>
    d.rooms().some((r) => r.id === room) ? undefined : { ok: false, output: `No room "${room}". Rooms: ${d.rooms().map((r) => r.id).join(', ')}` };

  /** The document of a room's draft, as it would be on the head. */
  async function drafted(room: string): Promise<RoomDocument> {
    const { draft } = await d.drafts.read(room);
    if (!draft) throw new ViewError('no-draft', `There is no draft of ${room}.`);
    const head = d.history.head(room);
    if (head.version !== draft.base) throw new ViewError('no-draft', `The draft is of version ${draft.base}; ${room} is at version ${head.version} now. draft "new" starts over.`);
    const document = applied(head.document, draft);
    if (!document) throw new ViewError('no-draft', 'The draft no longer fits. draft "new" starts over.');
    return document;
  }

  async function change(args: unknown, ctx: ToolContext): Promise<ToolResult> {
    const { room, base, ops, reason, importance, tells, draft } = args as { room: string; base: number; ops: unknown; reason: string; tells?: string; draft?: 'new' | 'keep' | 'use' | null; importance?: 'low' | 'normal' | 'high' };
    const unknown = unknownRoom(room);
    if (unknown) return unknown;
    await d.open(room);
    if (failures.turn !== ctx.turn) failures = { turn: ctx.turn, rooms: new Map() };
    const fail = (output: string): ToolResult => {
      failures.rooms.set(room, (failures.rooms.get(room) ?? 0) + 1);
      return { ok: false, output, effort: 'high' };
    };
    const drafts = draft ? await d.drafts.read(room) : undefined;
    const kept = drafts?.draft;
    const building = draft === 'keep' || draft === 'use';
    const used = draft === 'use' ? drafts!.uses[ctx.key] : undefined;
    if (draft === 'use' && !used && !kept) return fail(`There is no draft of ${room}.`);
    // Read against the base, not the head: a call run again after a restart moved the head itself.
    const from = used ?? (building ? kept : undefined);
    if (from && !used && from.base !== base) return fail(`The draft is of version ${from.base}, not ${base}. draft "new" starts over.`);
    let at: RoomDocument | undefined;
    try {
      const before = d.history.outcome({ room, redo: base });
      at = from && !used ? applied(before, from) : before;
    } catch (e) {
      if (!(e instanceof DataError)) throw e;
      return fail(`stale: ${room} has no version ${base}. View it again.`);
    }
    if (!at) return fail(`The draft no longer fits ${room}. draft "new" starts over.`);
    // Asked about, or in place: what comes now is a draft of its own, with its own names.
    const spent = !!from && !used && draft === 'keep' && Object.values(drafts!.uses).some((u) => u.id === from.id);
    const id = used?.id ?? (from && !spent ? from.id : ctx.key);
    const earlier = from && !used ? (spent ? renamed(from.ops, from.id, id) : from.ops) : [];
    if (spent) at = applied(d.history.outcome({ room, redo: base }), { id, ops: earlier }) ?? at;
    const again = draft !== 'use' && !!kept?.calls.includes(ctx.key);
    const onlyDraft = draft === 'use' && Array.isArray(ops) && !ops.length;
    const read: OpsResult = used ? { ok: true, ops: used.ops, names: [] } : again ? { ok: true, ops: kept!.ops, names: [] }
      : onlyDraft ? { ok: true, ops: [], names: [] } : readOps(ops, id, await d.parser(), d.scripts ? { ...at, catalog: d.catalog?.() } : undefined);
    const whole = !read.ok ? [] : used || again ? read.ops : joinOps(earlier, read.ops);
    const told = used ? used.tells : tells?.trim() || from?.tells;
    const codes = whole.some((op) => op.op === 'script');
    if (codes && !told) return fail('A change of code needs "tells": one sentence on what works differently for the user.');
    if (!read.ok && (failures.rooms.get(room) ?? 0) < MAX_FAILURES) return fail(read.error);
    const patch = { id, ops: whole };
    const names = read.ok && read.names.length ? [`Names: ${read.names.join(', ')}`] : [];
    const done = (version: number, notes: string[] = []): ToolResult => ({
      ok: true,
      output: [`Done: ${room} is at version ${version}.`, ...names, ...notes].join('\n'),
      effort: 'medium',
      undo: { deed: { kind: 'room', room, version, ...(codes && { tells: told }) }, action: { kind: 'room', room, version } },
    });
    if (again) return { ok: true, output: 'Kept in the draft.', effort: 'medium' };
    // Asked before anything else: a call run again after a restart is never checked against a head it moved itself.
    const committed = draft === 'new' || draft === 'keep' ? null : d.history.committed({ room, patch });
    if (committed === 'duplicate') return fail('duplicate: this call already made a different change.');
    if (committed) return done(committed.version);
    if ((failures.rooms.get(room) ?? 0) >= MAX_FAILURES)
      return { ok: false, output: `${MAX_FAILURES} changes to ${room} failed in this turn. Stop here, tell the user plainly if it matters, and write what you learned in your notebook.` };

    const here = d.here();
    const checked = await d.check({
      room, base, patch, actor: 'her', herRoom: d.rooms().some((r) => r.id === room && r.hers),
      ...(here?.room === room && { instance: { page: here.page, params: here.params } }),
    });
    if (!checked.ok) return fail(['Not changed:', ...findingLines(checked.errors, checked.warnings)].join('\n'));
    if (draft === 'new' || draft === 'keep') {
      const calls = [...(building && !spent ? kept?.calls ?? [] : []), ctx.key];
      await d.drafts.write(room, { draft: { id, base, ops: whole, calls, ...(told && { tells: told }) }, uses: drafts!.uses });
      return {
        ok: true, effort: 'medium',
        output: ['Kept in the draft; nothing in the room changed. Look at it with draft, or put it in place with draft "use".',
          ...(spent ? ['The names in it are new: the earlier draft was asked about or is in place.', `u.${from!.id}.… is now u.${id}.…`] : []),
          ...(checked.size === 'major' ? ['The user will be asked when you use it.'] : []), ...names, ...findingLines([], checked.warnings)].join('\n'),
      };
    }
    if (draft === 'use' && !used)
      await d.drafts.write(room, { ...drafts!, uses: { ...drafts!.uses, [ctx.key]: { id, base, ops: whole, ...(told && { tells: told }) } } });
    if (checked.size === 'major' && !ctx.consented)
      return { ok: false, output: '', effort: 'medium', consent: { question: reason, about: { kind: 'room', room }, target: { kind: 'room', room, base } } };
    const structure = whole.some((op) => (op.op === 'type.put' && op.change) || (op.op === 'type.drop' && op.remove));
    const saved = codes || structure ? await d.backup?.() : undefined;
    if (structure && saved === false) return fail('Not changed: no backup of the data could be made, and a change of structures needs one. Try again later.');
    const notes: string[] = [];
    let converted;
    const converts = convertsIn(whole);
    if (converts.length) {
      if (!d.records || !d.settle) return fail('convert cannot run on this device');
      const tried = await tryConverts(converts, { records: d.records, settle: d.settle, parser: d.parser, catalog: () => d.catalog?.() ?? new Catalog([]) });
      const keep = whole.some((op) => op.op === 'type.put' && op.failed === 'keep');
      if (tried.failed && !keep) return fail(['Not changed:', ...tried.lines, "Fix convert, or add failed: 'keep' to leave the failed records as they are."].join('\n'));
      notes.push(...tried.lines);
      converted = tried.converted;
    }
    let result;
    try {
      result = d.history.change({
        room, base, patch, actor: 'her', size: checked.size, reason, ...(importance && { importance }), ...(ctx.consented && { consent: true as const }),
        ...(converted && { converted }),
      });
    } catch (e) {
      if (e instanceof DataError && e.code === 'data_rejected') return fail('Not changed: ' + e.message);
      throw e;
    }
    if (result.ok && structure) notes.push(...usedElsewhere(room, whole));
    if (result.ok) return done(result.version, [...notes, ...findingLines([], checked.warnings)]);
    if (result.reason === 'stale') return fail(`stale: the room is now at version ${result.head}. View it again.`);
    if (result.reason === 'pinned') return fail(`pinned by the user: ${result.nodes.join(', ')}`);
    return fail(result.reason);
  }

  /** The convert functions in a patch, with the definitions they go from and to. */
  function convertsIn(ops: PatchOp[]): Convert[] {
    const cat = d.catalog?.();
    return ops.flatMap((op) => op.op === 'type.put' && op.change && typeof op.convert === 'string' && cat?.def(op.type.id)
      ? [{ name: op.name, id: op.type.id, from: cat.def(op.type.id)!, to: op.type as Convert['to'], source: op.convert }] : []);
  }
  /** Other rooms whose code uses a type the change changed (data layer §4.1.1, other rooms). */
  function usedElsewhere(room: string, ops: PatchOp[]): string[] {
    const ids = new Set(ops.flatMap((op) => (op.op === 'type.put' && op.change ? [op.type.id] : op.op === 'type.drop' && op.remove && op.id ? [op.id] : [])));
    const cat = d.catalog?.();
    const lines: string[] = [];
    for (const r of d.rooms()) {
      if (r.id === room) continue;
      let doc: RoomDocument;
      try { doc = d.history.head(r.id).document; } catch { continue; }
      const names = [...(doc.data?.read ?? []), ...(doc.data?.write ?? [])];
      const uses = names.filter((n) => ids.has(doc.types?.[n]?.id ?? cat?.byName(n)?.id ?? ''));
      if (uses.length) lines.push(`${r.id} uses ${[...new Set(uses)].join(', ')}; look at it.`);
    }
    return lines;
  }

  return [
    {
      spec: {
        name: 'room.view',
        description: 'Look at a page of a room. Parts: units (the component tree with ids), map (what is where), relations (alignment, free space, overlaps), data (records it reads), blocks (block cells of a region, or the art of a node), history, script (what the names in the room mean and do). Returns the room version, which room.change needs as base.',
        parameters: {
          type: 'object',
          properties: {
            room: { type: 'string' },
            page: { type: 'string', description: 'default: the page the user is on, else the first page' },
            parts: { type: 'array', items: { type: 'string', enum: [...VIEW_PARTS] }, minItems: 1 },
            node: { type: 'string', description: 'with blocks or history: one node' },
            region: closed({ x: number, y: number, w: number, h: number }),
            draft: { type: 'boolean', description: 'true: the room as your draft would make it' },
          },
          required: ['room', 'parts'],
          additionalProperties: false,
        },
      },
      async run(args) {
        const { draft, ...r } = args as ViewRequest & { draft?: boolean | null };
        const unknown = unknownRoom(r.room);
        if (unknown) return unknown;
        await d.open(r.room);
        const here = d.here();
        const page = r.page ?? (here?.room === r.room && here.page ? here.page : undefined);
        try {
          return { ok: true, output: await d.view({ ...r, ...(page && { page }), ...(draft && { draft: await drafted(r.room) }) }), effort: 'medium' };
        } catch (e) {
          if (e instanceof ViewError) return { ok: false, output: e.message };
          throw e;
        }
      },
    },
    {
      images: true,
      spec: {
        name: 'room.look',
        description: `See a page of a room as a picture, as it would look on the user's screen. node or region shows a part of it, larger. hour is the light at that hour (20 is evening). acts taps, switches or types into nodes in a scratch copy, in order, and shows the page before and after each; nothing is really done. shots shows moving art at several moments. At most ${MAX_MOMENTS} moments in all. Photos are grey boxes; block particles, the hops of things that move, and a page that opens are not shown.`,
        parameters: {
          type: 'object',
          properties: {
            room: { type: 'string' },
            page: { type: 'string', description: 'default: the page the user is on, else the first page' },
            node: { type: 'string', description: 'only this node, all its copies' },
            region: closed({ x: number, y: number, w: number, h: number }),
            hour: { type: 'number', description: '0 to 24; default: now' },
            acts: {
              type: 'array', maxItems: MAX_ACTS,
              items: { type: 'object', properties: { node: { type: 'string' }, value: { type: 'string', description: 'what to type' } }, required: ['node'], additionalProperties: false },
            },
            shots: { type: 'integer', description: 'default 1' },
            seconds: { type: 'number', description: 'the time the shots cover; default 2, at most 10' },
            draft: { type: 'boolean', description: 'true: the room as your draft would make it' },
          },
          required: ['room'],
          additionalProperties: false,
        },
      },
      async run(args) {
        const { draft, ...r } = args as LookRequest & { draft?: boolean | null };
        const unknown = unknownRoom(r.room);
        if (unknown) return unknown;
        await d.open(r.room);
        const here = d.here();
        const page = r.page ?? (here?.room === r.room && here.page ? here.page : undefined);
        try {
          const { text, picture } = await d.look({ ...r, ...(page && { page }), ...(draft && { draft: await drafted(r.room) }) });
          return { ok: true, output: text, picture };
        } catch (e) {
          if (e instanceof ViewError) return { ok: false, output: e.message };
          console.warn('[agent] room.look failed', e);
          return { ok: false, output: 'The picture could not be drawn.' };
        }
      },
    },
    {
      spec: {
        name: 'room.change',
        description: 'Change a room: add, remove, move or edit nodes, or put your own art. View the room first and pass its version as base. New nodes and arts are named "new.1", "new.2", …. The change is checked before it is made; when it is refused, read the findings, fix it and try again. A big change waits for the user to allow it. You see only text unless you look: for a change people will see, you can first keep it as a draft, look at it with room.look draft (also at night, hour 20, and with acts to tap it), correct it, and put it in place with draft "use" when you like it. manual.read "rooms" explains the ops.' + (d.scripts ? ' You may also change the room\'s code: manual.read "code".' : ''),
        parameters: {
          type: 'object',
          properties: {
            room: { type: 'string' },
            base: { type: 'integer' },
            ops: {
              type: 'array', items: { type: 'object' },
              description: 'e.g. {"op":"add","parent":"<id>","at":{"last":true},"node":{"type":"text-frame","id":"new.1","text":"Hello"}}',
            },
            reason: { type: 'string', minLength: 1, maxLength: 200, description: "why, in the user's language; they may read it" },
            importance: { type: 'string', enum: ['low', 'normal', 'high'] },
            draft: { type: 'string', enum: ['new', 'keep', 'use'], description: 'new: keep these ops as a fresh draft; keep: add them to the draft; use: put the draft in place, with these ops if any. Without it the change is made now' },
            ...(d.scripts && { tells: { type: 'string', minLength: 1, maxLength: 200, description: "when you change code: one sentence, in the user's language, on what works differently for them; they read it" } }),
          },
          required: ['room', 'base', 'ops', 'reason'],
          additionalProperties: false,
        },
      },
      run: (args, _signal, ctx) => change(args, ctx),
    },
    {
      spec: {
        name: 'me.move',
        description: 'Walk your own body somewhere in a room: peek from an edge (at: 0 top to 1 bottom), or stand free (x: 0 start to 1 end, y: 0 top to 1 bottom). False when the user pinned you, or when you just moved.',
        parameters: {
          type: 'object',
          properties: {
            room: { type: 'string' },
            to: { anyOf: [closed({ edge: { type: 'string', enum: ['start', 'end'] }, at: number }), closed({ x: number, y: number })] },
          },
          required: ['room', 'to'],
          additionalProperties: false,
        },
      },
      async run(args) {
        const { room, to } = args as { room: string; to: BodyPlacement };
        return unknownRoom(room) ?? { ok: true, output: String(d.move(room, to)) };
      },
    },
  ];
}
