/** What she does with her memory, as data; debug mode shows it in the chat (§4.9). */
export interface MemoryAct {
  op: 'write' | 'read' | 'search';
  /** The file, or the words she searched for. */
  target: string;
  /** What she wrote. */
  text?: string;
}

const OPS: Record<string, MemoryAct['op']> = { 'memory.write': 'write', 'memory.read': 'read', 'chat.search': 'search' };

export function memoryAct(tool: string, rawArgs: string): MemoryAct | undefined {
  const op = Object.hasOwn(OPS, tool) ? OPS[tool] : undefined;
  if (!op) return undefined;
  try {
    const args = JSON.parse(rawArgs) as { path?: unknown; query?: unknown; content?: unknown };
    const target = String((op === 'search' ? args.query : args.path) ?? '');
    return { op, target, ...(op === 'write' && { text: String(args.content ?? '') }) };
  } catch {
    return undefined;
  }
}
