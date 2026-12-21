/** Where the user keeps the archive: a folder they pick on the phone. */
import { Directory, File } from 'expo-file-system';

const cancelled = (e: unknown) => /cancel/i.test(`${(e as { code?: string })?.code ?? ''} ${e instanceof Error ? e.message : ''}`);

/** False when the user backs out. The file is read back before it counts. */
export async function saveArchive(name: string, text: string): Promise<boolean> {
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch (e) {
    if (cancelled(e)) return false;
    throw e;
  }
  const file = folder.createFile(name, 'application/json');
  await file.write(text);
  if ((await file.text()) !== text) throw new Error('The archive was not written whole');
  return true;
}

export async function openArchive(): Promise<string | null> {
  const picked = await File.pickFileAsync({ mimeTypes: '*/*' });
  return picked.canceled ? null : picked.result.text();
}
