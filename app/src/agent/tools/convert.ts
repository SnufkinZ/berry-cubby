/**
 * Tries her convert functions on copies of all the records of a type, in the
 * sandbox, before a change (data layer §4.1.1). Nothing is written here.
 */
import { fieldsToIds, fieldsToNames, type Catalog } from '../../data/catalog';
import { DataError, fieldsFor, isObject, type Fields } from '../../data/schema';
import type { StoredRecord } from '../../data/store';
import type { Converted } from '../../data/structures';
import type { ExprParser } from './patchOps';
import type { Convert } from './typeOps';

export const MAX_CONVERTED = 10_000;
const BATCH = 200;
const SHOWN = 10;

export interface ConvertDeps {
  /** The live records of a type, by ids. */
  records(typeId: string): StoredRecord[];
  catalog(): Catalog;
  settle(script: string): Promise<{ ok: true; state: Record<string, unknown> } | { ok: false; detail: string }>;
  parser(): Promise<ExprParser>;
}
export interface Tried { converted: Record<string, Converted>; lines: string[]; failed: number }

const scriptFor = (source: string, records: unknown[]) => `const records = ${JSON.stringify(records)}
const convert = (${source})
const out = useState('out', records.map((r) => {
  try {
    const v = convert(r)
    return v && typeof v === 'object' && !Array.isArray(v) ? { v: JSON.parse(JSON.stringify(v)) } : { e: 'convert must return a record object' }
  } catch (e) {
    return { e: String(e && e.message ? e.message : e).slice(0, 200) }
  }
}))`;

export async function tryConverts(converts: readonly Convert[], d: ConvertDeps): Promise<Tried> {
  const converted: Record<string, Converted> = {};
  const lines: string[] = [];
  let failed = 0;
  const parser = await d.parser();
  for (const c of converts) {
    const records = d.records(c.id);
    if (records.length > MAX_CONVERTED) throw new DataError('data_limit', `${c.name} has ${records.length} records; convert works on at most ${MAX_CONVERTED}`);
    const checks = d.catalog().with({ [c.name]: c.to }).ids();
    const label = (key: string) => Object.entries(c.to.fields).find(([, f]) => f.id === key)?.[0] ?? key;
    const made: Converted = new Map();
    const problems: string[] = [];
    for (let at = 0; at < records.length; at += BATCH) {
      const batch = records.slice(at, at + BATCH);
      const input = batch.map(r => ({ ...fieldsToNames(c.from, r.fields), id: r.id, owner: r.owner, createdAt: r.createdAt, updatedAt: r.updatedAt }));
      let results: { v?: unknown; e?: string }[] | undefined;
      let whole: string | undefined;
      try {
        const settled = await d.settle(parser.herScript(scriptFor(c.source, input)).script);
        if (settled.ok && Array.isArray(settled.state.out)) results = settled.state.out as typeof results;
        else whole = settled.ok ? 'no result' : settled.detail;
      } catch (e) {
        whole = e instanceof Error ? e.message : 'cannot be read';
      }
      batch.forEach((r, i) => {
        const got = results?.[i];
        let error = whole ?? got?.e;
        let fields: Fields | null = null;
        if (!error && isObject(got?.v)) {
          const { id: _i, owner: _o, createdAt: _c, updatedAt: _u, type: _t, ...v } = got.v;
          try {
            const byIds = fieldsToIds(c.to, v as Fields) as Fields;
            const hidden = new Set(Object.values(c.to.fields).filter(f => f.hidden).map(f => f.id));
            const shown = Object.fromEntries(Object.entries(byIds).filter(([k]) => !hidden.has(k)));
            fields = { ...fieldsFor(c.id, shown, true, checks, false, label), ...Object.fromEntries(Object.entries(byIds).filter(([k]) => hidden.has(k))) };
          } catch (e) {
            if (!(e instanceof DataError)) throw e;
            error = e.message;
          }
        }
        if (!fields) problems.push(`${r.id}: ${error ?? 'failed'}`);
        made.set(r.id, { updatedAt: r.updatedAt, fields, ...(!fields && { error: error ?? 'failed' }) });
      });
    }
    converted[c.id] = made;
    failed += problems.length;
    lines.push(`${c.name}: ${records.length - problems.length} of ${records.length} records converted${problems.length ? `, ${problems.length} failed` : ''}.`,
      ...problems.slice(0, SHOWN).map(p => '  ' + p), ...(problems.length > SHOWN ? [`  … and ${problems.length - SHOWN} more`] : []));
  }
  return { converted, lines, failed };
}
