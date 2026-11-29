import { Directory, File, Paths } from 'expo-file-system';
import type { Files } from './files';

const fileAt = (path: string) => new File(Paths.document, path);

function ensureParent(path: string) {
  const parent = path.split('/').slice(0, -1).join('/');
  if (parent) new Directory(Paths.document, parent).create({ intermediates: true, idempotent: true });
}

/** The app's documents directory. */
export function appFiles(): Files {
  return {
    async append(path, text) {
      const file = fileAt(path);
      if (!file.exists) {
        ensureParent(path);
        file.create({ intermediates: true });
      }
      await file.write(text, { append: true });
    },
    async write(path, text) {
      const file = fileAt(path);
      if (!file.exists) {
        ensureParent(path);
        file.create({ intermediates: true });
      }
      await file.write(text);
    },
    async read(path) {
      const file = fileAt(path);
      return file.exists ? file.text() : null;
    },
    async remove(path) {
      const file = fileAt(path);
      if (file.exists) file.delete();
    },
    async list(dir) {
      const out: string[] = [];
      const walk = (d: Directory, prefix: string) => {
        if (!d.exists) return;
        for (const entry of d.list()) {
          if (entry instanceof Directory) walk(entry, `${prefix}${entry.name}/`);
          else out.push(`${prefix}${entry.name}`);
        }
      };
      walk(new Directory(Paths.document, dir), `${dir.replace(/\/$/, '')}/`);
      return out.sort();
    },
  };
}
