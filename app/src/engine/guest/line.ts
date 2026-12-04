/** Lines before what she wrote: the compiled function's head, "use strict" and the app's first line. */
const BEFORE = 4;

/** An error's message, with the line of the room's script it came from when the engine knows it. */
export function withLine(e: unknown): string {
  const message = e instanceof Error ? e.message : typeof e === 'string' ? e : 'guest exception';
  try {
    const line = Number(/<input>:(\d+)/.exec(String(((e as Error).cause as Error | undefined ?? (e as Error)).stack))?.[1]) - BEFORE;
    return line > 0 ? `${message.slice(0, 250)} (line ${line})` : message;
  } catch {
    return message;
  }
}
