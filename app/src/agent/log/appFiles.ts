import { Directory, File, Paths } from 'expo-file-system';
import type { Files } from './files';


const fileAt = (path: string) => new File(Paths.document, path);

/** The app's documents directory. */
export function appFiles(): Files {
  return {
    async append(path, text) {
      const file = fileAt(path);
      if (!file.exists) {
        const parent = path.split('/').slice(0, -1).join('/');
        if (parent) new Directory(Paths.document, parent).create({ intermediates: true, idempotent: true });
        file.create({ intermediates: true });
      }
      await file.write(text, { append: true });
    },
    async read(path) {
      const file = fileAt(path);
      return file.exists ? file.text() : null;
    },
    async remove(path) {
      const file = fileAt(path);
      if (file.exists) file.delete();
    },
  };
}
