/** Her room and body tools (design_agent §4.5, her_view §5.1). */
import type { CheckRequest, CheckResult } from '../../checker/checker';
import { findingLines } from '../../checker/findings';
import type { RoomHistory } from '../../history/RoomHistory';
import type { Params } from '../../protocol';
import type { BodyPlacement } from '../../shell/body';
import { VIEW_PARTS, ViewError, type ViewRequest } from '../../view/herView';
import { MAX_ACTS, MAX_MOMENTS, type Look, type LookRequest } from '../../view/look';
import type { Tool, ToolContext, ToolResult } from '../runner/agentMind';
import { DataError } from '../../data/schema';
import { readOps, type ExprParser, type RoomCode } from './patchOps';

export interface RoomToolDeps {
  /** The installed rooms, and whether each is her own. */
  rooms(): { id: string; hers: boolean }[];
  /** Installs a room nobody has opened yet. */
  open(room: string): Promise<void>;
  history: RoomHistory;
  parser(): Promise<ExprParser>;
  /** Whether she may write code here. */
  scripts: boolean;
  /** Copies the data before she changes code. */
  backup?(): Promise<unknown>;
  check(r: CheckRequest): Promise<CheckResult>;
  view(r: ViewRequest): Promise<string>;
  look(r: LookRequest): Promise<Look>;
  /** The page the user is on. */
  here(): { room: string; page: string; params: Params } | undefined;
  move(room: string, to: BodyPlacement): boolean;
}

const MAX_FAILURES = 3;
const number = { type: 'number' };
const closed = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export function roomTools(d: RoomToolDeps): Tool[] {
  /** Failed changes in the current turn, by room. */
  let failures = { turn: '', rooms: new Map<string, number>() };

  const unknownRoom = (room: string): ToolResult | undefined =>
    d.rooms().some((r) => r.id === room) ? undefined : { ok: false, output: `No room "${room}". Rooms: ${d.rooms().map((r) => r.id).join(', ')}` };

  async function change(args: unknown, ctx: ToolContext): Promise<ToolResult> {
    const { room, base, ops, reason, importance, tells } = args as { room: string; base: number; ops: unknown; reason: string; tells?: string; importance?: 'low' | 'normal' | 'high' };
    const unknown = unknownRoom(room);
    if (unknown) return unknown;
    await d.open(room);
    if (failures.turn !== ctx.turn) failures = { turn: ctx.turn, rooms: new Map() };
    const fail = (output: string): ToolResult => {
      failures.rooms.set(room, (failures.rooms.get(room) ?? 0) + 1);
      return { ok: false, output, effort: 'high' };
    };
    // Read against the base, not the head: a call run again after a restart moved the head itself.
    let code: RoomCode | undefined;
    try {
      code = d.scripts ? d.history.outcome({ room, redo: base }) : undefined;
    } catch (e) {
      if (!(e instanceof DataError)) throw e;
      return fail(`stale: ${room} has no version ${base}. View it again.`);
    }
    const read = readOps(ops, ctx.key, await d.parser(), code);
    const codes = read.ok && read.ops.some((op) => op.op === 'script');
    if (codes && !tells?.trim()) return fail('A change of code needs "tells": one sentence on what works differently for the user.');
    if (!read.ok && (failures.rooms.get(room) ?? 0) < MAX_FAILURES) return fail(read.error);
    const patch = { id: ctx.key, ops: read.ok ? read.ops : [] };
    const done = (version: number, notes: string[] = []): ToolResult => ({
      ok: true,
      output: [`Done: ${room} is at version ${version}.`, ...(read.ok && read.names.length ? [`Names: ${read.names.join(', ')}`] : []), ...notes].join('\n'),
      effort: 'medium',
      undo: { deed: { kind: 'room', room, version, ...(codes && { tells }) }, action: { kind: 'room', room, version } },
    });
    // Asked before anything else: a call run again after a restart is never checked against a head it moved itself.
    const committed = d.history.committed({ room, patch });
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
    if (checked.size === 'major' && !ctx.consented)
      return { ok: false, output: '', effort: 'medium', consent: { question: reason, about: { kind: 'room', room }, target: { kind: 'room', room, base } } };
    if (codes) await d.backup?.();
    const result = d.history.change({
      room, base, patch, actor: 'her', size: checked.size, reason, ...(importance && { importance }), ...(ctx.consented && { consent: true as const }),
    });
    if (result.ok) return done(result.version, findingLines([], checked.warnings));
    if (result.reason === 'stale') return fail(`stale: the room is now at version ${result.head}. View it again.`);
    if (result.reason === 'pinned') return fail(`pinned by the user: ${result.nodes.join(', ')}`);
    return fail(result.reason);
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
          },
          required: ['room', 'parts'],
          additionalProperties: false,
        },
      },
      async run(args) {
        const r = args as ViewRequest;
        const unknown = unknownRoom(r.room);
        if (unknown) return unknown;
        await d.open(r.room);
        const here = d.here();
        const page = r.page ?? (here?.room === r.room && here.page ? here.page : undefined);
        try {
          return { ok: true, output: await d.view({ ...r, ...(page && { page }) }), effort: 'medium' };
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
          },
          required: ['room'],
          additionalProperties: false,
        },
      },
      async run(args) {
        const r = args as LookRequest;
        const unknown = unknownRoom(r.room);
        if (unknown) return unknown;
        await d.open(r.room);
        const here = d.here();
        const page = r.page ?? (here?.room === r.room && here.page ? here.page : undefined);
        try {
          const { text, picture } = await d.look({ ...r, ...(page && { page }) });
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
        description: 'Change a room: add, remove, move or edit nodes, or put your own art. View the room first and pass its version as base. New nodes and arts are named "new.1", "new.2", …. The change is checked before it is made; when it is refused, read the findings, fix it and try again. A big change waits for the user to allow it. manual.read "rooms" explains the ops.' + (d.scripts ? ' You may also change the room\'s code: manual.read "code".' : ''),
        parameters: {
          type: 'object',
          properties: {
            room: { type: 'string' },
            base: { type: 'integer' },
            ops: {
              type: 'array', minItems: 1, items: { type: 'object' },
              description: 'e.g. {"op":"add","parent":"<id>","at":{"last":true},"node":{"type":"text-frame","id":"new.1","text":"Hello"}}',
            },
            reason: { type: 'string', minLength: 1, maxLength: 200, description: "why, in the user's language; they may read it" },
            importance: { type: 'string', enum: ['low', 'normal', 'high'] },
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
