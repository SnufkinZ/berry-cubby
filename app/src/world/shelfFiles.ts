/** Where the pictures of the places lie: the app's cache, which the system may empty. */
import { Directory, File, Paths } from 'expo-file-system';

const folder = () => new Directory(Paths.cache, 'places');
const all = () => {
  const dir = folder();
  return dir.exists ? dir.list().filter((f): f is File => f instanceof File) : [];
};

export const files = {
  there: true,
  names: (): string[] => all().map((f) => f.name),
  async read(name: string): Promise<Uint8Array> {
    return new File(folder(), name).bytes();
  },
  async write(name: string, bytes: Uint8Array): Promise<void> {
    folder().create({ intermediates: true, idempotent: true });
    // Whole or not at all: the app may be closed meanwhile.
    const draft = new File(folder(), 'draft');
    if (draft.exists) draft.delete();
    draft.create();
    draft.write(bytes);
    await draft.move(new File(folder(), name));
  },
  /** Keeps the newest. */
  trim(most: number) {
    const old = all().sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0)).slice(most);
    for (const f of old) f.delete();
  },
};
