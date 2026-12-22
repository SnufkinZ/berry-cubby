/**
 * A folder of shared storage the user picked, such as an Obsidian vault
 * (docs/in_process/plan_obsidian.md §7). `tree` is its address from the
 * system's picker; ids are the provider's own and good only under that tree.
 * Failures carry a `code`: ERR_FOLDER_ACCESS, _MISSING, _NAME, _NOT_EMPTY,
 * _NOT_TEXT, _TOO_LARGE, or _FAILED_ and the kind. The message may name a file.
 */
export interface FolderEntry {
  id: string;
  name: string;
  folder: boolean;
  /** Milliseconds; 0 when the provider does not say. */
  modified: number;
  size: number;
}

export interface FolderSearch {
  hits: { path: string; id: string; modified: number; line: string }[];
  matched: number;
  /** Notes found; how many were read, passed over for their size, or could not be read. */
  notes: number;
  read: number;
  tooLarge: number;
  failed: number;
  /** Folders that could not be listed. */
  unlisted: number;
  /** The search stopped before it had looked at everything. */
  timeUp: boolean;
  listMs: number;
  ms: number;
}

export interface FolderState {
  read: boolean;
  write: boolean;
  /** Null when the folder is gone. */
  name: string | null;
  /** Tells one picked folder from another; two addresses may be the same folder. */
  identity: string;
}

export interface SharedFolder {
  state(tree: string): Promise<FolderState>;
  list(tree: string, folder: string | null): Promise<FolderEntry[]>;
  /** `rev` is a hash of the file's bytes. */
  readText(tree: string, id: string, maxBytes: number): Promise<{ text: string; rev: string }>;
  writeText(tree: string, id: string, text: string): Promise<void>;
  /** Refused with ERR_FOLDER_NAME when the name is taken. */
  createFile(tree: string, folder: string | null, name: string): Promise<FolderEntry>;
  createFolder(tree: string, folder: string | null, name: string): Promise<FolderEntry>;
  /** A file or an empty folder; a full one is refused with ERR_FOLDER_NOT_EMPTY. */
  remove(tree: string, id: string): Promise<void>;
  search(tree: string, folder: string | null, words: string[], terms: string[], limit: number, milliseconds: number): Promise<FolderSearch>;
  release(tree: string): Promise<void>;
}

/** Only Android has it, and only a build made since the module was added. */
export const sharedFolder: SharedFolder | null = null;
