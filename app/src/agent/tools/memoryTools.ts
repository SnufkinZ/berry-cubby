/** Her memory and chat tools (design_agent §4.5). */
import type { ChatIndex } from '../memory/chatIndex';
import type { MemoryStore } from '../memory/store';
import type { Tool } from '../runner/agentMind';

export function memoryTools(store: MemoryStore, chat: ChatIndex): Tool[] {
  return [
    {
      spec: {
        name: 'memory.list',
        description: 'List your memory files: summary.md (what you know about the user), notebook/ (your notes), diary/ (your diary) and sessions/ (accounts of past conversations), each with its first line.',
        parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
      },
      async run() {
        const files = await store.list();
        if (!files.length) return { ok: true, output: 'No memory files yet.' };
        return { ok: true, output: files.map((f) => `${f.path} — ${f.about}`).join('\n') };
      },
    },
    {
      spec: {
        name: 'memory.read',
        description: 'Read one of your memory files by its path from memory.list.',
        parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
      },
      async run(args) {
        const { path } = args as { path: string };
        const text = await store.read(path);
        return text === null ? { ok: false, output: `No file ${path}` } : { ok: true, output: text || '(empty)' };
      },
    },
    {
      spec: {
        name: 'memory.write',
        description: 'Write your own note in notebook/<name>.md. Use it for things you want to remember: what to call the user, promises, ideas. mode "append" adds to the end; "replace" rewrites the note.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'notebook/<name>.md' },
            content: { type: 'string' },
            mode: { type: 'string', enum: ['replace', 'append'] },
          },
          required: ['path', 'content', 'mode'],
          additionalProperties: false,
        },
      },
      async run(args) {
        const { path, content, mode } = args as { path: string; content: string; mode: 'replace' | 'append' };
        return store.writeNote(path, content, mode);
      },
    },
    {
      spec: {
        name: 'chat.search',
        description: 'Search your past conversations with the user. Returns matching messages with their time. Use it before saying you remember something.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            before: { type: 'string', description: 'ISO date or time, optional' },
            after: { type: 'string', description: 'ISO date or time, optional' },
            limit: { type: 'integer', minimum: 1, maximum: 30 },
          },
          required: ['query'],
          additionalProperties: false,
        },
      },
      async run(args) {
        const { query, before, after, limit } = args as { query: string; before?: string; after?: string; limit?: number };
        const hits = await chat.search(query, { before, after, limit });
        if (!hits.length) return { ok: true, output: 'Nothing found.' };
        return { ok: true, output: hits.map((h) => `[${h.at}] ${h.from === 'user' ? 'They' : 'You'}: ${h.text}`).join('\n') };
      },
    },
  ];
}
