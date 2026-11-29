/**
 * Keeps keys out of every message the agent stores or shows. Providers
 * sometimes echo a masked key in errors (`sk-proj-****abcd`); even a
 * fragment never reaches the log or the trace.
 */
const KEY_LIKE = /\b(?:(?:sk|gsk|xai)[-_][A-Za-z0-9_\-*.]{3,}[A-Za-z0-9_\-*]|AIza[A-Za-z0-9_-]{20,})/g;

export function redact(text: string, key?: string | null): string {
  let out = key && key.length >= 8 ? text.split(key).join('[key]') : text;
  out = out.replace(KEY_LIKE, '[key]');
  return out;
}
