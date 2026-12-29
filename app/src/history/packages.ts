import type { RoomBlueprint, RoomPackage } from '../engine/types';
import { DataError } from '../data/schema';
import { hashObject } from './objects';
import { expandMusic, rememberWallArt } from '../music/wallArt';
import type { RoomHistory } from './RoomHistory';
import type { RoomDocument } from './types';

export type { RoomBlueprint } from '../engine/types';

export function packageFromDocument(id: string, stored: RoomDocument): RoomPackage {
  // Music walls are drawn from their scores (design_music §4.4).
  const document = expandMusic(id, stored);
  const { pages, script, data, types } = document;
  const arts = Object.fromEntries(
    Object.entries(document.arts).map(([name, art]) => {
      const hash = hashObject(art);
      if (!Object.hasOwn(stored.arts, name)) rememberWallArt(hash, art);
      return [name, hash];
    }),
  );
  const content = { format: 1 as const, id, pages, script, ...(document.blocks && { blocks: document.blocks }), ...(data && { data }), ...(types && { types }), arts };
  return { ...content, hash: hashObject(content) };
}

/** The room a blueprint holds, with its art checked. */
export function blueprintDocument(blueprint: RoomBlueprint): RoomDocument {
  const { pages, script, data } = blueprint;
  const arts = Object.fromEntries(
    Object.entries(blueprint.arts ?? {}).map(([name, ref]) => {
      const art = blueprint.artObjects?.[ref];
      if (!art || hashObject(art) !== ref)
        throw new DataError('history_format', 'Missing or invalid blueprint art ' + name);
      return [name, art];
    }),
  );
  return { pages, script, arts, ...(blueprint.blocks && { blocks: blueprint.blocks }), ...(data && { data }) };
}

export function openBlueprint(history: RoomHistory, blueprint: RoomBlueprint, pinnable: boolean) {
  const { id, hash } = blueprint;
  const existing = history.existingHead(id);
  if (existing) return packageFromDocument(id, existing.document);
  history.create({ room: id, pinnable, blueprint: { id, hash, document: blueprintDocument(blueprint) } });
  return packageFromDocument(id, history.head(id).document);
}
