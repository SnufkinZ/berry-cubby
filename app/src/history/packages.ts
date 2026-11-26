import type { RoomPackage } from '../engine/types';
import type { Art } from '../blocks/types';
import { DataError } from '../data/schema';
import { hashObject } from './objects';
import type { RoomHistory } from './RoomHistory';
import type { RoomDocument } from './types';

export function packageFromDocument(id: string, document: RoomDocument): RoomPackage {
  const { pages, script, data } = document;
  const arts = Object.fromEntries(
    Object.entries(document.arts).map(([name, art]) => [name, hashObject(art)]),
  );
  const content = { format: 1 as const, id, pages, script, ...(data && { data }), arts };
  return { ...content, hash: hashObject(content) };
}

/** An installable blueprint supplies the bytes for each art hash in its engine package. */
export type RoomBlueprint = RoomPackage & { artObjects?: Record<string, Art> };
export function openBlueprint(history: RoomHistory, blueprint: RoomBlueprint, pinnable: boolean) {
  const { id, pages, script, data, hash } = blueprint;
  const existing = history.existingHead(id);
  if (existing) return packageFromDocument(id, existing.document);
  const arts = Object.fromEntries(
    Object.entries(blueprint.arts ?? {}).map(([name, ref]) => {
      const art = blueprint.artObjects?.[ref];
      if (!art || hashObject(art) !== ref)
        throw new DataError('history_format', 'Missing or invalid blueprint art ' + name);
      return [name, art];
    }),
  );
  history.create({
    room: id,
    pinnable,
    blueprint: { id, hash, document: { pages, script, arts, ...(data && { data }) } },
  });
  return packageFromDocument(id, history.head(id).document);
}
