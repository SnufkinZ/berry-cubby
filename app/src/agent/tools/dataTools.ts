/** Her way to get data back: what was written over, the trash, and backups (data layer §5.11). */
import type { Backups } from '../../data/backups';
import { DataError, schema, type FieldPatch, type TypeName } from '../../data/schema';
import type { RoomHistory } from '../../history/RoomHistory';
import type { DataStore, StoredRecord } from '../../data/store';
import type { Tool, ToolResult } from '../runner/agentMind';

const TYPES = Object.keys(schema);
const SHOWN = 20;
const CUT = 60;
const cut = (s: string) => (Array.from(s).length > CUT ? Array.from(s).slice(0, CUT - 1).join('') + '…' : s);
const fieldsText = (f: FieldPatch) => JSON.stringify(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? cut(v) : v])));
const recordText = (r: StoredRecord) => `${r.type} ${r.id} ${r.owner}${r.deletedAt ? ` removed ${r.deletedAt}` : ''} ${fieldsText(r.fields)}`;
const limited = { type: 'integer', minimum: 1, maximum: 100 };

export function dataTools(store: DataStore, backups: Backups, rooms: RoomHistory): Tool[] {
  /** When the code of that version ran: until the next version that changed the code. */
  function ran(room: string, version: number) {
    const [from, ...later] = rooms.history(room, version - 1);
    if (from?.version !== version) return null;
    const until = later.find((e) => e.script)?.time;
    return { since: from.time, ...(until && { until }) };
  }

  async function restore(args: unknown): Promise<ToolResult> {
    const a = args as { from: 'history' | 'trash' | 'room' | 'backup'; seq?: number; id?: string; room?: string; since?: string; version?: number; backup?: string; type?: TypeName };
    const need = (key: 'seq' | 'id' | 'room' | 'since' | 'backup'): ToolResult => ({ ok: false, output: `from ${a.from} needs ${key}` });
    if (a.from === 'backup') {
      if (!a.backup) return need('backup');
      const r = await backups.restore({ backup: a.backup, actor: 'her', ...(a.type && { type: a.type }), ...(a.id && { id: a.id }) });
      if (r.ok) return { ok: true, output: `${r.restored} records brought back.` };
      return { ok: false, output: { unknown: 'Not in that backup.', damaged: 'That backup cannot be read. Try another.', 'no-backup': 'Nothing was changed: the state now could not be backed up first.' }[r.reason] };
    }
    if (a.from === 'history' && a.seq === undefined) return need('seq');
    if (a.from === 'trash' && !a.id) return need('id');
    if (a.from === 'room' && !a.room) return need('room');
    const time = a.from === 'room' && a.version !== undefined ? ran(a.room!, a.version) : null;
    if (a.from === 'room' && a.version !== undefined && !time) return { ok: false, output: `${a.room} has no version ${a.version}.` };
    if (a.from === 'room' && !time && (!a.since || !Number.isFinite(Date.parse(a.since)))) return need('since');
    if (!(await backups.before())) return { ok: false, output: 'Nothing was changed: the state now could not be backed up first.' };
    if (a.from === 'room') {
      const { restored, left } = store.takeBackRoom({ room: a.room!, ...(time ?? { since: new Date(a.since!).toISOString() }), actor: 'her' });
      return { ok: true, output: [`${restored.length} records put back.`, ...(left.length ? [`Left alone, because something else wrote them since: ${left.slice(0, SHOWN).join(', ')}`] : [])].join('\n') };
    }
    const found = store.putBack(a.from === 'history' ? { seq: a.seq! } : { id: a.id! }, 'her');
    return found ? { ok: true, output: recordText(found) } : { ok: false, output: 'Not found.' };
  }

  return [
    {
      spec: {
        name: 'data.history',
        description: 'What records were before they were written: newest first, each with a seq for data.restore. what: changes (kept 90 days) or trash (removed records).',
        parameters: {
          type: 'object',
          properties: {
            what: { type: 'string', enum: ['changes', 'trash'] }, type: { type: 'string', enum: TYPES }, id: { type: 'string' },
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
          const shown = items.filter((r) => (!a.type || r.type === a.type) && (!a.id || r.id === a.id));
          return { ok: true, output: [`${total} in the trash.`, ...shown.map(recordText)].join('\n') };
        }
        const { what: _, limit, ...filter } = a;
        const list = store.kept({ ...filter, limit: limit ?? SHOWN });
        return {
          ok: true,
          output: list.length ? list.map((k) => `seq ${k.seq} ${k.time} ${k.room ? `room ${k.room}` : k.actor} ${k.op} ${k.type} ${k.id} before: ${k.before ? `${k.before.deletedAt ? 'removed ' : ''}${fieldsText(k.before.fields)}` : 'did not exist'}`).join('\n') : 'None.',
        };
      }),
    },
    {
      spec: {
        name: 'data.backups',
        description: 'Backups of all data, newest first. With backup, the records in it.',
        parameters: { type: 'object', properties: { backup: { type: 'string' }, type: { type: 'string', enum: TYPES }, limit: limited }, additionalProperties: false },
      },
      run: async (args) => guarded(async () => {
        const a = args as { backup?: string; type?: string; limit?: number };
        if (!a.backup) {
          const list = await backups.list();
          return { ok: true, output: list.length ? list.slice(0, a.limit ?? SHOWN).map((b) => `${b.id} ${b.tags.join(',')}`).join('\n') : 'None yet.' };
        }
        const records = await backups.read(a.backup).catch(() => null);
        if (!records) return { ok: false, output: 'That backup cannot be read.' };
        const shown = records.filter((r) => !a.type || r.type === a.type);
        return { ok: true, output: [`${shown.length} records`, ...shown.slice(0, a.limit ?? SHOWN).map(recordText)].join('\n') };
      }),
    },
    {
      spec: {
        name: 'data.restore',
        description: 'Get data back. from history: one record as it was before seq. trash: one removed record by id. room: take back everything a room wrote since a time, or while the code of one version ran. backup: one record (id), one type, or everything; records made since stay. A backup is made first.',
        parameters: {
          type: 'object',
          properties: {
            from: { type: 'string', enum: ['history', 'trash', 'room', 'backup'] }, seq: { type: 'integer' }, id: { type: 'string' },
            room: { type: 'string' }, since: { type: 'string', description: 'ISO 8601 instant' }, version: { type: 'integer' }, backup: { type: 'string' }, type: { type: 'string', enum: TYPES },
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
