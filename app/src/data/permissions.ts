import { checkType, DataError, isObject, reject, type DataManifest, type TypeName } from './schema.ts';

export function checkManifest(value: unknown): DataManifest {
  if (!isObject(value)) reject('Invalid data manifest');
  for (const key of ['read', 'write']) {
    const names = value[key];
    if (!Array.isArray(names)) reject('Expected an array of record types');
    for (const name of names) checkType(name);
  }
  return { read: value.read as TypeName[], write: value.write as TypeName[] };
}

export function grant(manifest: DataManifest | undefined, type: TypeName, write: boolean) {
  checkType(type);
  if (!manifest?.write.includes(type) && (write || !manifest?.read.includes(type)))
    throw new DataError('data_denied', 'Room cannot ' + (write ? 'write ' : 'read ') + type);
}

