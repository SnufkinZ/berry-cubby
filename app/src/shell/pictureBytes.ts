import { Directory, File, Paths } from 'expo-file-system';

export const pictureBytes = async (uri: string): Promise<Uint8Array> => new File(uri).bytes();

/** Deletes a copy made on the way here. Only in the cache: nothing of the user's own is touched. */
export function letGo(uri: string | undefined): void {
  if (!uri?.startsWith(Paths.cache.uri)) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (error) {
    console.warn('[pictures] a copy was left in the cache', error);
  }
}

let swept = false;
/** Copies left when the app closed halfway. Once, before the first picture. */
export function sweepCopies(): void {
  if (swept) return;
  swept = true;
  try {
    for (const entry of Paths.cache.list()) {
      const ours = entry instanceof Directory ? ['ImageManipulator', 'ImagePicker'].includes(entry.name) : entry.name.startsWith('keyboard-');
      if (ours) entry.delete();
    }
  } catch (error) {
    console.warn('[pictures] the cache was not swept', error);
  }
}
