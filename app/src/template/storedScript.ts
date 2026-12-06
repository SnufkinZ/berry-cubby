/** The stored form of a room script: what was written, between the app's own first and last line. No parser here. */
import { HELPERS, SCRIPT_APIS } from './ast.ts';

export const DATA_APIS = ['db', 'useQuery', 'useRecord'];
/** Sockets named in the first line only when the script uses them, so other rooms' scripts stay as they were. */
const SOCKETS = [...DATA_APIS, 'music'];

/** The script as rooms store it. */
export function storedScript({ bindings, body }: { bindings: string[]; body: string }): string {
  const sockets = SOCKETS.filter((name) => new RegExp('\\b' + name + '\\b').test(body) && !bindings.includes(name));
  return [`const { ${[...SCRIPT_APIS, ...sockets, ...HELPERS].join(', ')} } = __api;`, body, `return { ${bindings.join(', ')} };`].join('\n');
}

/** A stored script without the app's first and last line. */
export function writtenScript(stored: string): string {
  const lines = stored.split('\n');
  if (/^const \{.*\} = __api;$/.test(lines[0])) lines.shift();
  if (/^return \{.*\};$/.test(lines[lines.length - 1])) lines.pop();
  return lines.join('\n').trim();
}
