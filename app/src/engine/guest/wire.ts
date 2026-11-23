/** Compact JSON written in bounded chunks. A very long string is never quoted in one allocation. */
export function encode(value: unknown, write: (chunk: string) => void, dates?: (string | number)[][]) {
  let chunk = '';
  const ancestors = new Set<object>();
  const path: (string | number)[] = [];
  function append(s: string) {
    chunk += s;
    if (chunk.length >= 2048) { write(chunk); chunk = ''; }
  }
  function quote(v: string) {
    append('"');
    for (let i = 0; i < v.length;) {
      let end = Math.min(i + 512, v.length);
      const last = v.charCodeAt(end - 1);
      if (end < v.length && last >= 0xd800 && last <= 0xdbff) end--;
      append(JSON.stringify(v.slice(i, end)).slice(1, -1));
      i = end;
    }
    append('"');
  }
  function visit(v: unknown) {
    if (typeof v === 'string') { quote(v); return; }
    if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) {
      append(JSON.stringify(v)); return;
    }
    if (!v || typeof v !== 'object' || ancestors.has(v)) throw new Error('state must contain JSON values or Dates');
    if (v instanceof Date && dates) {
      dates.push(path.slice(1)); // strip the checkpoint's "state" key
      append(JSON.stringify(Date.prototype.getTime.call(v)));
      return;
    }
    const array = Array.isArray(v);
    if (!array && Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)
      throw new Error('unsupported object in room result');
    ancestors.add(v);
    append(array ? '[' : '{');
    let index = 0;
    function child(k: string | number, item: unknown) {
      if (index++) append(',');
      if (!array) { quote(String(k)); append(':'); }
      path.push(k); visit(item); path.pop();
    }
    if (array) {
      for (let i = 0; i < v.length; i++) child(i, v[i]);
    } else {
      for (const key of Object.keys(v)) child(key, (v as Record<string, unknown>)[key]);
    }
    append(array ? ']' : '}');
    ancestors.delete(v);
  }
  visit(value);
  if (chunk.length) write(chunk);
}
