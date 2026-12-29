/** Where the user keeps the archive: a folder they pick on the phone. */
import { Directory, File } from 'expo-file-system';

const cancelled = (e: unknown) => /cancel/i.test(`${(e as { code?: string })?.code ?? ''} ${e instanceof Error ? e.message : ''}`);

/** Null when the user backs out. */
export async function pickFolder(): Promise<Directory | null> {
  try {
    return await Directory.pickDirectoryAsync();
  } catch (e) {
    if (cancelled(e)) return null;
    throw e;
  }
}

/** False when the user backs out. The file is read back before it counts. */
export async function saveArchive(name: string, text: string, kind = 'application/json'): Promise<boolean> {
  const folder = await pickFolder();
  if (!folder) return false;
  const file = folder.createFile(name, kind);
  await file.write(text);
  if ((await file.text()) !== text) throw new Error('The archive was not written whole');
  return true;
}

export async function openArchive(): Promise<string | null> {
  const picked = await File.pickFileAsync({ mimeTypes: '*/*' });
  return picked.canceled ? null : picked.result.text();
}
