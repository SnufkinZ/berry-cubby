/** Immutable snapshot parts. Readers dispatch on format before interpreting any references. */
import { sha256 } from 'js-sha256';
import { canonical } from '../protocol/canonical';
import type { Art } from '../blocks/types';
import { DataError } from '../data/schema';
import type { SqlConnection } from '../data/store';
import type { RoomDocument } from './types';
export { canonical } from '../protocol/canonical';

export const hashObject = (value: unknown) => sha256(canonical(value));

interface Manifest {
  blocks?: true;
  format: 1;
  pages: { name: string; tree: string }[];
  arts: Record<string, string>;
  /** Score text by name, as object hashes; absent in manifests written before scores existed. */
  scores?: Record<string, string>;
  script: string;
  data?: RoomDocument['data'];
  types?: RoomDocument['types'];
  title?: string;
  icon?: string;
}
export function saveDocument(db: SqlConnection, doc: RoomDocument): string {
  function put(value: unknown) {
    const body = canonical(value);
    const hash = sha256(body);
    db.runSync('INSERT INTO objects(hash,body) VALUES(?,?) ON CONFLICT(hash) DO NOTHING', hash, body);
    return hash;
  }
  const manifest: Manifest = {
    format: 1,
    ...(doc.blocks && { blocks: doc.blocks }),
    pages: doc.pages.map((p) => ({ name: p.name, tree: put(p.tree) })),
    arts: Object.fromEntries(Object.entries(doc.arts).map(([name, art]) => [name, put(art)])),
    ...(doc.scores && Object.keys(doc.scores).length && { scores: Object.fromEntries(Object.entries(doc.scores).map(([name, abc]) => [name, put(abc)])) }),
    script: put(doc.script),
    data: doc.data,
    ...(doc.types && { types: doc.types }),
    ...(doc.title !== undefined && { title: doc.title }),
    ...(doc.icon !== undefined && { icon: doc.icon }),
  };
  return put(manifest);
}
type ReadObject = <T>(hash: string) => T;
type Adapter = (manifest: Manifest, read: ReadObject) => RoomDocument;
export const formatOne: Adapter = (m, read) => ({
  ...(m.blocks && { blocks: m.blocks }),
  pages: m.pages.map((p) => ({ name: p.name, tree: read(p.tree) })),
  arts: Object.fromEntries(Object.entries(m.arts).map(([name, hash]) => [name, read<Art>(hash)])),
  ...(m.scores && { scores: Object.fromEntries(Object.entries(m.scores).map(([name, hash]) => [name, read<string>(hash)])) }),
  script: read(m.script),
  ...(m.data && { data: m.data }),
  ...(m.types && { types: m.types }),
  ...(m.title !== undefined && { title: m.title }),
  ...(m.icon !== undefined && { icon: m.icon }),
});
export function readObject<T>(db: SqlConnection, key: string): T {
  // One web SQLite worker reply is bounded. A page or art object can span several replies.
  const chunk = 96 * 1024;
  const row = db.getFirstSync<{ body: string; chars: number }>(
    'SELECT substr(body,1,?) AS body,length(body) AS chars FROM objects WHERE hash=?',
    chunk,
    key,
  );
  if (!row) throw new DataError('history_format', 'Missing snapshot object ' + key);
  let body = row.body;
  for (let offset = chunk; offset < row.chars; offset += chunk) {
    body += db.getFirstSync<{ part: string }>(
      'SELECT substr(body,?,?) AS part FROM objects WHERE hash=?',
      offset + 1,
      chunk,
      key,
    )!.part;
  }
  return JSON.parse(body);
}

export function readDocument(
  db: SqlConnection,
  hash: string,
  adapters: ReadonlyMap<number, Adapter>,
): RoomDocument {
  const read: ReadObject = (key) => readObject(db, key);
  const manifest = read<Manifest>(hash);
  const adapt = adapters.get(manifest.format);
  if (!adapt) throw new DataError('history_format', 'Unsupported room document format ' + manifest.format);
  return adapt(manifest, read);
}
/** Only the script of a stored document. */
export const readScript = (db: SqlConnection, manifest: string) => readObject<string>(db, readObject<Manifest>(db, manifest).script);
