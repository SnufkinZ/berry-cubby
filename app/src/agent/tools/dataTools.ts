/** Her way to get data back: what was written over, the trash, and backups (data layer §5.11). */
import type { Backups } from '../../data/backups';
import { DataError, type FieldPatch, type TypeName } from '../../data/schema';
import type { RoomHistory } from '../../history/RoomHistory';
import type { DataStore, StoredRecord } from '../../data/store';
import type { Tool, ToolResult } from '../runner/agentMind';


const SHOWN = 20;
const CUT = 60;
const cut = (s: string) => (Array.from(s).length > CUT ? Array.from(s).slice(0, CUT - 1).join('') + '…' : s);
const fieldsText = (f: FieldPatch) => JSON.stringify(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? cut(v) : v])));
const recordText = (r: StoredRecord & { typeName?: string }) => `${r.typeName ?? r.type} ${r.id} ${r.owner}${r.deletedAt ? ` removed ${r.deletedAt}` : ''} ${fieldsText(r.fields)}`;
const limited = { type: 'integer', minimum: 1, maximum: 100 };

export function dataTools(store: DataStore, backups: Backups, rooms: RoomHistory): Tool[] {
  /** Records by the names she sees now. */
  const shown = (r: StoredRecord) => recordText(store.named(r));
  /** A type's id now, for filters by name. */
  const idOf = (type?: string) => (type === undefined ? undefined : store.view(undefined, true)[type]?.id ?? store.removedTypes().find((t) => t.name === type)?.id ?? type);
  /** When the code of that version ran: until the next version that changed the code. */
  function ran(room: string, version: number) {
    const [from, ...later] = rooms.history(room, version - 1);
    if (from?.version !== version) return null;
    const until = later.find((e) => e.script)?.time;
    return { since: from.time, ...(until && { until }) };
  }

  async function restore(args: unknown): Promise<ToolResult> {
    const a = args as { from: 'history' | 'trash' | 'room' | 'backup'; seq?: number; id?: string; room?: string; since?: string; version?: number; backup?: string; type?: TypeName; field?: string };
    const need = (key: 'seq' | 'id' | 'room' | 'since' | 'backup'): ToolResult => ({ ok: false, output: `from ${a.from} needs ${key}` });
    if (a.from === 'backup') {
      if (!a.backup) return need('backup');
      const r = await backups.restore({ backup: a.backup, actor: 'her', ...(a.type && { type: a.type }), ...(a.id && { id: a.id }) });
      if (r.ok) return { ok: true, output: `${r.restored} records brought back.` };
      if (r.reason === 'taken') return { ok: false, output: `Nothing was changed: ${r.detail}.` };
      return { ok: false, output: { unknown: 'Not in that backup.', damaged: 'That backup cannot be read. Try another.', 'no-backup': 'Nothing was changed: the state now could not be backed up first.' }[r.reason] };
    }
    if (a.from === 'trash' && a.room && !a.id && !a.type) {
      const back = rooms.bringBack(a.room);
      if (back.ok) return { ok: true, output: `${a.room} is back, in the rooms list. dock.arrange can put it in the dock.` };
      return { ok: false, output: back.reason === 'too-many' ? 'Too many rooms of yours are in use. Remove one first.' : `No removed room ${a.room} in the trash.` };
    }
    if (a.from === 'history' && a.seq === undefined) return need('seq');
    if (a.from === 'trash' && !a.id && !a.type) return need('id');
    if (a.from === 'room' && !a.room) return need('room');
    const time = a.from === 'room' && a.version !== undefined ? ran(a.room!, a.version) : null;
    if (a.from === 'room' && a.version !== undefined && !time) return { ok: false, output: `${a.room} has no version ${a.version}.` };
    if (a.from === 'room' && !time && (!a.since || !Number.isFinite(Date.parse(a.since)))) return need('since');
    if (!(await backups.before())) return { ok: false, output: 'Nothing was changed: the state now could not be backed up first.' };
    if (a.from === 'room') {
      const { restored, left } = store.takeBackRoom({ room: a.room!, ...(time ?? { since: new Date(a.since!).toISOString() }), actor: 'her' });
      return { ok: true, output: [`${restored.length} records put back.`, ...(left.length ? [`Left alone, because something else wrote them since: ${left.slice(0, SHOWN).join(', ')}`] : [])].join('\n') };
    }
    if (a.from === 'trash' && !a.id && a.field) {
      const back = store.restoreField(a.type!, a.field, 'her');
      if (!back) return { ok: false, output: `No removed field ${a.type}.${a.field} in the trash.` };
      return { ok: true, output: `${a.type}.${a.field} is back; ${back.restored} records have their values again.` };
    }
    if (a.from === 'trash' && !a.id) {
      const back = store.restoreType(a.type!, 'her');
      if (!back) return { ok: false, output: `No removed type ${a.type} in the trash.` };
      return { ok: true, output: [`${a.type} is back, with its records.`, ...(back.left.length ? [`Left alone, because something else wrote them since: ${back.left.slice(0, SHOWN).join(', ')}`] : [])].join('\n') };
    }
    const found = store.putBack(a.from === 'history' ? { seq: a.seq! } : { id: a.id! }, 'her');
    return found ? { ok: true, output: shown(found) } : { ok: false, output: 'Not found.' };
  }

  return [
    {
      spec: {
        name: 'data.history',
        description: 'What records were before they were written: newest first, each with a seq for data.restore. what: changes (kept 90 days) or trash (removed records, types, fields and rooms).',
        parameters: {
          type: 'object',
          properties: {
            what: { type: 'string', enum: ['changes', 'trash'] }, type: { type: 'string' }, id: { type: 'string' },
            room: { type: 'string', description: 'only what this room wrote' }, limit: limited,
          },
          required: ['what'],
          additionalProperties: false,
        },
      },
      run: async (args) => guarded(async () => {
        const a = args as { what: 'changes' | 'trash'; type?: TypeName; id?: string; room?: string; limit?: number };
        if (a.what === 'trash') {
          const { total, items } = store.trash(a.limit ?? SHOWN);
          const types = store.removedTypes().filter((t) => !a.type || t.name === a.type);
          const id = idOf(a.type);
          const records = items.filter((r) => (!id || r.type === id) && (!a.id || r.id === a.id));
          const gone = a.type || a.id ? [] : rooms.herRooms({ removed: true }).filter((r) => r.removed && (!a.room || r.room === a.room));
          return { ok: true, output: [
            ...gone.map((r) => `room ${r.room} "${r.title}" removed ${r.removed}; data.restore from trash with room brings it back`),
            ...types.map((t) => `type ${t.name} removed ${t.removed}, ${t.records} records; data.restore from trash with type brings it back`),
            ...store.removedFields().filter((f) => !a.type || f.type === a.type)
              .map((f) => `field ${f.type}.${f.field} removed ${f.removed}, values of ${f.records} records; data.restore from trash with type and field brings it back`),
            `${total} records in the trash.`, ...records.map(shown)].join('\n') };
        }
        const { what: _, limit, ...filter } = a;
        const list = store.kept({ ...filter, ...(filter.type && { type: idOf(filter.type) }), limit: limit ?? SHOWN });
        return {
          ok: true,
          output: list.length ? list.map((k) => {
            const before = k.before && store.named(k.before);
            return `seq ${k.seq} ${k.time} ${k.room ? `room ${k.room}` : k.actor} ${k.op} ${before?.typeName ?? k.type} ${k.id} before: ${before ? `${before.deletedAt ? 'removed ' : ''}${fieldsText(before.fields)}` : 'did not exist'}`;
          }).join('\n') : 'None.',
        };
      }),
    },
    {
      spec: {
        name: 'data.backups',
        description: 'Backups of all data, newest first. With backup, the records in it.',
        parameters: { type: 'object', properties: { backup: { type: 'string' }, type: { type: 'string' }, limit: limited }, additionalProperties: false },
      },
      run: async (args) => guarded(async () => {
        const a = args as { backup?: string; type?: string; limit?: number };
        if (!a.backup) {
          const list = await backups.list();
          return { ok: true, output: list.length ? list.slice(0, a.limit ?? SHOWN).map((b) => `${b.id} ${b.tags.join(',')}`).join('\n') : 'None yet.' };
        }
        const records = await backups.read(a.backup).catch(() => null);
        if (!records) return { ok: false, output: 'That backup cannot be read.' };
        const id = idOf(a.type);
        const held = records.filter((r) => !id || r.type === id);
        return { ok: true, output: [`${held.length} records`, ...held.slice(0, a.limit ?? SHOWN).map(shown)].join('\n') };
      }),
    },
    {
      spec: {
        name: 'data.restore',
        description: 'Get data back. from history: one record as it was before seq. trash: one removed record by id, a removed type with its records by type, a removed field with its values by type and field, or a removed room by room. room: take back everything a room wrote since a time, or while the code of one version ran. backup: one record (id), one type, or everything; records made since stay. A backup is made first.',
        parameters: {
          type: 'object',
          properties: {
            from: { type: 'string', enum: ['history', 'trash', 'room', 'backup'] }, seq: { type: 'integer' }, id: { type: 'string' }, field: { type: 'string', description: 'with trash and type: a removed field' },
            room: { type: 'string' }, since: { type: 'string', description: 'ISO 8601 instant' }, version: { type: 'integer' }, backup: { type: 'string' }, type: { type: 'string' },
          },
          required: ['from'],
          additionalProperties: false,
        },
      },
      run: async (args) => guarded(() => restore(args)),
    },
  ];
}

async function guarded(action: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await action();
  } catch (e) {
    if (e instanceof DataError) return { ok: false, output: e.message };
    throw e;
  }
}
