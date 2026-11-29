/**
 * Where the session log lives. Native builds use the documents directory
 * (expo-file-system, files.native.ts); web has no file system, so the
 * browser's storage holds each file as one value (files.web.ts). Tests use
 * the in-memory store.
 */
export interface Files {
  append(path: string, text: string): Promise<void>;
  read(path: string): Promise<string | null>;
  remove(path: string): Promise<void>;
}

export function memoryFiles(): Files & { dump(): Record<string, string> } {
  const files = new Map<string, string>();
  return {
    async append(path, text) {
      files.set(path, (files.get(path) ?? '') + text);
    },
    async read(path) {
      return files.get(path) ?? null;
    },
    async remove(path) {
      files.delete(path);
    },
    dump: () => Object.fromEntries(files),
  };
}

/**
 * Serializes appends per path, so lines from concurrent writers never
 * interleave or race a read-modify-write backend.
 */
export function serialized(files: Files): Files {
  const tails = new Map<string, Promise<void>>();
  return {
    append(path, text) {
      const next = (tails.get(path) ?? Promise.resolve()).then(() => files.append(path, text));
      tails.set(path, next.catch(() => undefined));
      return next;
    },
    async read(path) {
      await tails.get(path);
      return files.read(path);
    },
    async remove(path) {
      await tails.get(path);
      return files.remove(path);
    },
  };
}
