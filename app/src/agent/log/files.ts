/**
 * Where the agent keeps its files: the session log and her memory. Native
 * builds use the documents directory (expo-file-system, appFiles.ts); web
 * has no file system, so the browser's storage holds each file as one
 * value (appFiles.web.ts). Tests use the in-memory store.
 */
export interface Files {
  append(path: string, text: string): Promise<void>;
  /** Replaces the whole file. */
  write(path: string, text: string): Promise<void>;
  read(path: string): Promise<string | null>;
  remove(path: string): Promise<void>;
  /** Every file under `dir`, recursively, as full paths, sorted. */
  list(dir: string): Promise<string[]>;
}

export function memoryFiles(): Files & { dump(): Record<string, string> } {
  const files = new Map<string, string>();
  return {
    async append(path, text) {
      files.set(path, (files.get(path) ?? '') + text);
    },
    async write(path, text) {
      files.set(path, text);
    },
    async read(path) {
      return files.get(path) ?? null;
    },
    async remove(path) {
      files.delete(path);
    },
    async list(dir) {
      const prefix = `${dir.replace(/\/$/, '')}/`;
      return [...files.keys()].filter((p) => p.startsWith(prefix)).sort();
    },
    dump: () => Object.fromEntries(files),
  };
}

/**
 * Serializes writes per path, so lines from concurrent writers never
 * interleave or race a read-modify-write backend.
 */
export function serialized(files: Files): Files {
  const tails = new Map<string, Promise<void>>();
  const queue = (path: string, op: () => Promise<void>) => {
    const next = (tails.get(path) ?? Promise.resolve()).then(op);
    tails.set(path, next.catch(() => undefined));
    return next;
  };
  return {
    append: (path, text) => queue(path, () => files.append(path, text)),
    write: (path, text) => queue(path, () => files.write(path, text)),
    async read(path) {
      await tails.get(path);
      return files.read(path);
    },
    remove: (path) => queue(path, () => files.remove(path)),
    async list(dir) {
      await Promise.all([...tails.entries()].filter(([p]) => p.startsWith(dir)).map(([, t]) => t));
      return files.list(dir);
    },
  };
}
