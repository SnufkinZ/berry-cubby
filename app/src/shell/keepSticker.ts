/** Saving what was sent in the chat to the user's own stickers (design_agent §4.16). */
import { currentCharacter, picturesOf, stickerLibrary } from '../agent/appMind';
import type { Message } from './conversation';

export type KeepResult = 'kept' | 'already' | 'full' | 'failed';

export const canKeep = (m: Message) => (m.from === 'her' ? !!m.sticker : m.from === 'user' && (!!m.sticker || !!m.pictures?.length));

export async function keepFrom(m: Message): Promise<KeepResult> {
  try {
    const library = stickerLibrary();
    if (m.from === 'her' && m.sticker) {
      const { id, name } = currentCharacter();
      return await library.add({ kind: 'sticker', sticker: { ...m.sticker, by: id, byName: name.en } });
    }
    if (m.from !== 'user') return 'failed';
    if (m.sticker) return await library.add({ kind: 'sticker', sticker: m.sticker });
    let result: KeepResult = 'failed';
    for (const { id } of m.pictures ?? []) {
      const picture = await picturesOf().read(id);
      if (!picture) continue;
      const how = await library.add({ kind: 'picture', picture });
      if (how === 'full') return how;
      if (result !== 'kept') result = how;
    }
    return result;
  } catch (error) {
    console.warn('[stickers] not saved', error);
    return 'failed';
  }
}
