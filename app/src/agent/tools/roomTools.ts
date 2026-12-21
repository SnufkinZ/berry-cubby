/** Her room and body tools (design_agent §4.5, her_view §5.1). */
import type { CheckRequest, CheckResult } from '../../checker/checker';
import { findingLines } from '../../checker/findings';
import { applyOverlay, type PatchOp } from '../../blocks/overlay';
import type { RoomDocument } from '../../history/types';
import { EMPTY_ROOM, ROOM_ID } from '../../history/emptyRoom';
import { MAX_HER_ROOMS } from '../../history/RoomHistory';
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
  /** The installed rooms, whether each is her own room, and whether she built it. */
  rooms(): { id: string; hers: boolean; built?: boolean }[];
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
  /** The saved dock (navigation §4.2); without it she builds rooms only into the rooms list. */
  dock?: {
    rooms(): string[];
    add(room: string): boolean;
    arrange(rooms: string[]): { ok: true; before: string[]; now: string[] } | { ok: false; error: string };
  };
}

/** The room with a patch on it, or nothing when it does not fit. */
function applied(before: RoomDocument, { id, ops }: { id: string; ops: PatchOp[] }): RoomDocument | undefined {
  const { tree, results: [result] } = applyOverlay(before, [{ id, ops }]);
  return result.ok ? tree : undefined;
}

const MAX_FAILURES = 6;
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
    if ((args as { create?: unknown }).create != null) return build(args, ctx);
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
      effort: 'high',
      undo: { deed: { kind: 'room', room, version, ...(codes && { tells: told }) }, action: { kind: 'room', room, version } },
    });
    if (again) return { ok: true, output: 'Kept in the draft.', effort: 'high' };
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
    if (!checked.ok) return fail(['Not changed:', ...findingLines(checked.errors, checked.warnings, checked.advice)].join('\n'));
    if (draft === 'new' || draft === 'keep') {
      const calls = [...(building && !spent ? kept?.calls ?? [] : []), ctx.key];
      await d.drafts.write(room, { draft: { id, base, ops: whole, calls, ...(told && { tells: told }) }, uses: drafts!.uses });
      return {
        ok: true, effort: 'high',
        output: ['Kept in the draft; nothing in the room changed. Look at it with draft, or put it in place with draft "use".',
          ...(spent ? ['The names in it are new: the earlier draft was asked about or is in place.', `u.${from!.id}.… is now u.${id}.…`] : []),
          ...(checked.size === 'major' ? ['The user will be asked when you use it.'] : []), ...names, ...findingLines([], checked.warnings, checked.advice)].join('\n'),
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
    if (result.ok) return done(result.version, [...notes, ...findingLines([], checked.warnings, checked.advice)]);
    if (result.reason === 'stale') return fail(`stale: the room is now at version ${result.head}. View it again.`);
    if (result.reason === 'pinned') return fail(`pinned by the user: ${result.nodes.join(', ')}`);
    return fail(result.reason);
  }

  /** A room she builds (design_agent §4.5): her ops on the empty room, version 1, behind the user's consent. */
  async function build(args: unknown, ctx: ToolContext): Promise<ToolResult> {
    const { room, base, ops, reason, importance, tells, draft, create } = args as {
      room: string; base: number; ops: unknown; reason: string; tells?: string; draft?: string | null; importance?: 'low' | 'normal' | 'high';
      create: { title?: unknown; icon?: unknown; dock?: unknown };
    };
    if (failures.turn !== ctx.turn) failures = { turn: ctx.turn, rooms: new Map() };
    const fail = (output: string): ToolResult => {
      failures.rooms.set(room, (failures.rooms.get(room) ?? 0) + 1);
      return { ok: false, output, effort: 'high' };
    };
    const title = typeof create.title === 'string' ? create.title.trim() : '';
    if (!title || [...title].length > 40) return fail('create needs "title": the room\'s name in your words, at most 40 characters.');
    if (create.icon != null && typeof create.icon !== 'string') return fail('create.icon names an art of this change, e.g. "new.1".');
    if (draft) return fail('A new room cannot be a draft. Build it, look at it with room.look, and change it after.');
    if (base !== 0) return fail('A new room has base 0.');
    if (!ROOM_ID.test(room)) return fail('A room id is lowercase letters, digits and dashes, starting with a letter.');
    const id = ctx.key;
    const patch = (whole: PatchOp[]) => ({ id, ops: whole });
    const read: OpsResult = Array.isArray(ops) && !ops.length && create.icon == null ? { ok: true, ops: [], names: [] }
      : readOps([...(Array.isArray(ops) ? ops : []), ...(typeof create.icon === 'string' ? [{ op: 'room.set', icon: create.icon }] : [])],
        id, await d.parser(), d.scripts ? { ...EMPTY_ROOM, catalog: d.catalog?.() } : undefined);
    // A call run again after a restart finds its room built.
    const built = read.ok ? d.history.committed({ room, patch: patch(read.ops) }) : null;
    if (built === 'duplicate') return fail('duplicate: this call already made a different change.');
    if (!built && d.rooms().some((r) => r.id === room)) return fail(`There is a room "${room}" already. Choose another id.`);
    if (!read.ok) return fail(read.error);
    const whole = read.ops;
    const codes = whole.some((op) => op.op === 'script');
    const told = tells?.trim();
    if (codes && !told) return fail('A room with code needs "tells": one sentence on what it does for the user.');
    if (whole.some((op) => op.op === 'type.put' && op.convert)) return fail('A new room has no records to convert. Leave out convert.');
    const names = read.names.length ? [`Names: ${read.names.join(', ')}`] : [];
    const deed = { kind: 'room' as const, room, act: 'build' as const, title, ...(codes && { tells: told }) };
    const done = (notes: string[]): ToolResult => ({
      ok: true,
      output: [`Done: ${room} is built, at version 1.`, ...names, ...notes].join('\n'),
      effort: 'high',
      undo: { deed: { ...deed, version: 1 }, action: { kind: 'build', room } },
    });
    if (built) return done([]);
    if ((failures.rooms.get(room) ?? 0) >= MAX_FAILURES)
      return { ok: false, output: `${MAX_FAILURES} tries at ${room} failed in this turn. Stop here, tell the user plainly if it matters, and write what you learned in your notebook.` };
    const mine = d.rooms().filter((r) => r.built).length;
    if (mine >= MAX_HER_ROOMS) return fail(`There are ${MAX_HER_ROOMS} rooms of yours already. Remove one first, with room.remove.`);
    const checked = await d.check({ room, base: 0, patch: patch(whole), actor: 'her', herRoom: false, create: { title } });
    if (!checked.ok) return fail(['Not built:', ...findingLines(checked.errors, checked.warnings, checked.advice)].join('\n'));
    if (!ctx.consented) return { ok: false, output: '', effort: 'medium', consent: { question: reason, about: deed, target: { kind: 'room', room, base: 0 } } };
    const structure = whole.some((op) => op.op === 'type.put' && op.change);
    const saved = codes || structure ? await d.backup?.() : undefined;
    if (structure && saved === false) return fail('Not built: no backup of the data could be made, and new structures need one. Try again later.');
    let result;
    try {
      result = d.history.build({ room, patch: patch(whole), title, consent: true, reason, ...(importance && { importance }) });
    } catch (e) {
      if (e instanceof DataError && e.code === 'data_rejected') return fail('Not built: ' + e.message);
      throw e;
    }
    if (!result.ok) {
      if (result.reason === 'taken') return fail(`The id "${room}" was used by a room before. Choose another.`);
      if (result.reason === 'too-many') return fail(`There are ${MAX_HER_ROOMS} rooms of yours already. Remove one first.`);
      if (result.reason === 'apply') return fail(`Not built: operation ${result.op + 1} failed: ${result.failure}.`);
      return fail(result.reason);
    }
    const notes: string[] = [];
    if (create.dock === true)
      notes.push(d.dock?.add(room) ? 'It is in the dock.' : 'The dock is full: it is in the rooms list only. dock.arrange can make room.');
    else notes.push('It is in the rooms list (profile menu, Rooms). create.dock or dock.arrange puts it in the dock.');
    return done([...notes, ...findingLines([], checked.warnings, checked.advice)]);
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
        description: 'Look at a page of a room. Parts: units (the component tree with ids), map (what is where), relations (alignment, free space, overlaps), data (records it reads), blocks (block cells of a region, or the art of a node), history, script (what the names in the room mean and do), music (its scores and their loudness; with node a music wall, the text of its score). Returns the room version, which room.change needs as base.',
        parameters: {
          type: 'object',
          properties: {
            room: { type: 'string' },
            page: { type: 'string', description: 'default: the page the user is on, else the first page' },
            parts: { type: 'array', items: { type: 'string', enum: [...VIEW_PARTS] }, minItems: 1 },
            node: { type: 'string', description: 'with blocks or history: one node; with music: a music wall, for its score text' },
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
          return { ok: false, output: `The picture could not be drawn: ${e instanceof Error ? e.message : 'unknown error'}` };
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
            create: {
              type: 'object',
              description: 'Build a new room instead: room is a new id (lowercase, digits, dashes), base 0, and the ops go onto an empty room (one page "main" whose root is "page"). The user is always asked first. manual.read "rooms" has an example.',
              properties: {
                title: { type: 'string', minLength: 1, maxLength: 40, description: "the room's name, in the user's language" },
                icon: { type: 'string', description: 'an art of these ops (e.g. "new.1"), at most 16×16 blocks, shown in the dock and the rooms list' },
                dock: { type: 'boolean', description: 'true: put it in the first free dock slot' },
              },
              required: ['title'],
              additionalProperties: false,
            },
          },
          required: ['room', 'base', 'ops', 'reason'],
          additionalProperties: false,
        },
      },
      run: (args, _signal, ctx) => change(args, ctx),
    },
    {
      spec: {
        name: 'room.remove',
        description: 'Remove a room you built: it leaves the dock and the rooms list. Its history and the records it wrote stay, and data.restore can bring it back. The user is always asked first.',
        parameters: {
          type: 'object',
          properties: {
            room: { type: 'string' },
            reason: { type: 'string', minLength: 1, maxLength: 200, description: "why, in the user's language; they read it" },
          },
          required: ['room', 'reason'],
          additionalProperties: false,
        },
      },
      async run(args, _signal, ctx) {
        const { room, reason } = args as { room: string; reason: string };
        const entry = d.rooms().find((r) => r.id === room);
        const title = entry ? d.history.herRooms().find((h) => h.room === room)?.title : undefined;
        if (!entry || !title) {
          // A call run again after a restart finds its room removed.
          if (d.history.herRooms({ removed: true }).some((h) => h.room === room && h.removed) && ctx.consented) return { ok: true, output: `${room} is removed.` };
          return { ok: false, output: entry ? `${room} is not a room you built; only those can be removed.` : `No room "${room}".` };
        }
        const deed = { kind: 'room' as const, room, act: 'remove' as const, title };
        const head = d.history.head(room).version;
        if (!ctx.consented) return { ok: false, output: '', effort: 'medium', consent: { question: reason, about: deed, target: { kind: 'room', room, base: head } } };
        const result = d.history.removeRoom(room);
        if (!result.ok) return { ok: false, output: result.reason };
        return { ok: true, output: `${room} is removed. data.restore with from "trash" and room brings it back.`, undo: { deed, action: { kind: 'remove', room } } };
      },
    },
    ...(d.dock ? [{
      spec: {
        name: 'dock.arrange',
        description: `Arrange the dock: the rooms in its slots, in order, at most 4 (Chat always comes after them). today stays in it. A slot the user pinned stays where it is. Rooms left out are still in the rooms list. The user sees a notice and can undo it.`,
        parameters: {
          type: 'object',
          properties: { rooms: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 4 } },
          required: ['rooms'],
          additionalProperties: false,
        },
      },
      async run(args: unknown): Promise<ToolResult> {
        const { rooms } = args as { rooms: string[] };
        const result = d.dock!.arrange(rooms);
        if (!result.ok) return { ok: false, output: result.error };
        return { ok: true, output: `The dock: ${result.now.join(', ')}, chat.`, undo: { deed: { kind: 'dock', rooms: result.now }, action: { kind: 'dock', before: result.before, now: result.now } } };
      },
    } satisfies Tool] : []),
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
