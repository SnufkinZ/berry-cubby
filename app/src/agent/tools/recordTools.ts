/** Her record tools. Her rights come from each record's stored owner (design_agent §4.5). */
import { BUILT_IN, DataError, fieldsFor, sameValue, specOf, type FieldPatch, type Fields, type TypeName, type TypeSpec } from '../../data/schema';
import type { DataStore, HerWrite } from '../../data/store';
import type { Deed } from '../mind';
import type { Tool, ToolContext, ToolResult } from '../runner/agentMind';

const SHOWN = 20;
const CUT = 80;
const cut = (s: string) => (Array.from(s).length > CUT ? Array.from(s).slice(0, CUT - 1).join('') + '…' : s);
const shown = (v: FieldPatch[string] | undefined) => (typeof v === 'string' ? cut(v) : v ?? null);
/** A type's fields in one line: `title text!, due date`. */
export const fieldsText = (spec: TypeSpec) => Object.entries(spec).map(([k, f]) => `${k} ${f.kind}${f.required ? '!' : ''}${f.choices ? `(${f.choices.join('|')})` : ''}${f.of ? `→${f.of}` : ''}`).join(', ');
const FIELDS = Object.entries(BUILT_IN).map(([t, spec]) => `${t}: ${fieldsText(spec)}`).join('; ') + '; and the types defined in rooms (manual.read "code" lists them)';

function changesOf(before: FieldPatch, after: FieldPatch): Extract<Deed, { kind: 'record' }>['changes'] {
  return Object.entries(after).filter(([k, v]) => !sameValue(before[k] ?? null, v))
    .map(([field, to]) => ({ field, from: shown(before[field]), to: shown(to) }));
}

export function recordTools(store: DataStore): Tool[] {
  function write(args: unknown, ctx: ToolContext): ToolResult {
    const a = args as { op: 'create' | 'update' | 'delete'; type: TypeName; id?: string; fields?: Fields; mine?: boolean; reason: string };
    if (a.op !== 'create' && !a.id) return { ok: false, output: `${a.op} needs the record's id` };
    if (a.op !== 'delete' && !a.fields) return { ok: false, output: `${a.op} needs fields` };
    const w: HerWrite =
      a.op === 'create' ? { op: 'create', type: a.type, owner: ctx.byMessage && !a.mine ? 'user' : 'me', fields: a.fields! }
      : a.op === 'update' ? { op: 'update', type: a.type, id: a.id!, fields: a.fields! }
      : { op: 'delete', type: a.type, id: a.id! };
    let expect: string | undefined;
    // A call run again after it was committed returns its result; the record may look different by now.
    if (w.op !== 'create' && !store.acted(ctx.key)) {
      const record = store.record(w.id);
      if (!record || record.deletedAt !== null || record.type !== w.type) return { ok: false, output: `No ${w.type} with id ${w.id}` };
      const fields = w.op === 'update' ? fieldsFor(w.type, w.fields, false, store.types()) : {};
      const mayAct = record.owner === 'me' || (w.op === 'update' && ctx.byMessage);
      if (!mayAct && !ctx.consented) {
        return {
          ok: false,
          output: '',
          consent: {
            question: a.reason,
            about: {
              kind: 'record', op: w.op, type: w.type, id: w.id, title: cut(String(record.fields.title ?? record.fields.body ?? '')),
              changes: changesOf(record.fields, fields),
            },
            target: { kind: 'record', id: w.id, updatedAt: record.updatedAt },
          },
        };
      }
      expect = ctx.consented?.kind === 'record' ? ctx.consented.updatedAt : record.updatedAt;
    }
    const result = store.act({ key: ctx.key, write: w, ...(expect !== undefined && { expect }) });
    if (!result.ok)
      return { ok: false, output: result.reason === 'changed' ? 'The record changed in the meantime. Look at it again.' : 'duplicate: this call already made a different write.' };
    if (!result.undo) return { ok: true, output: 'Nothing to change: it already has these values.' };
    const deed: Deed = {
      kind: 'record', op: w.op, type: w.type, id: result.id, title: cut(result.title),
      changes: w.op === 'update' ? changesOf(result.undo.before, result.fields) : [],
    };
    const past = { create: 'Created', update: 'Updated', delete: 'Deleted' }[w.op];
    return {
      ok: true,
      output: `${past} ${w.type} ${result.id}${w.op === 'create' ? ` (${w.owner === 'me' ? 'yours' : "the user's"})` : ''}.`,
      undo: { deed, action: { kind: 'record', undo: result.undo } },
    };
  }

  return [
    {
      spec: {
        name: 'records.query',
        description: `Find records. owner is "user" (theirs) or "me" (yours). where is by field: {"done": false} or {"due": {"lte": "2026-12-31"}} (eq, ne, lt, lte, gt, gte, in). Fields: ${FIELDS}.`,
        parameters: {
          type: 'object',
          properties: {
            type: { type: 'string' },
            where: { type: 'object' },
            limit: { type: 'integer', minimum: 1, maximum: 100 },
          },
          required: ['type'],
          additionalProperties: false,
        },
      },
      async run(args) {
        const { type, where, limit } = args as { type: TypeName; where?: Record<string, unknown>; limit?: number };
        return guarded(() => {
          const spec = specOf(store.types(), type);
          const { total, items } = store.records({ type, ...(where && { where }), orderBy: [['createdAt', 'desc']], limit: limit ?? SHOWN });
          if (!total) return { ok: true, output: 'None found.' };
          const lines = items.map((row) => {
            const fields = Object.entries(row).filter(([k]) => Object.hasOwn(spec, k)).map(([k, v]) => [k, shown(v)]);
            return `${row.id} ${row.owner} ${JSON.stringify(Object.fromEntries(fields))}`;
          });
          return { ok: true, output: [`${total} found${total > items.length ? `, ${items.length} shown, newest first` : ''}`, ...lines].join('\n') };
        });
      },
    },
    {
      spec: {
        name: 'records.write',
        description: `Create, update or delete a record. What you create because they asked belongs to the user; set mine for your own. In an update, null clears a field. Some writes wait for the user to allow them; then the output says so and the app runs it when they do, so never send it again. Fields: ${FIELDS}.`,
        parameters: {
          type: 'object',
          properties: {
            op: { type: 'string', enum: ['create', 'update', 'delete'] },
            type: { type: 'string' },
            id: { type: 'string', description: 'for update and delete' },
            fields: { type: 'object', description: 'for create and update' },
            mine: { type: 'boolean', description: 'create: this record is your own' },
            reason: { type: 'string', minLength: 1, maxLength: 200, description: "why, in the user's language; they may read it" },
          },
          required: ['op', 'type', 'reason'],
          additionalProperties: false,
        },
      },
      run: async (args, _signal, ctx) => guarded(() => write(args, ctx)),
    },
  ];
}

function guarded(action: () => ToolResult): ToolResult {
  try {
    return action();
  } catch (e) {
    if (e instanceof DataError) return { ok: false, output: e.message };
    throw e;
  }
}
