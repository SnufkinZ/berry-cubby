/**
 * What the system wrote about a crash or a stop (design_agent §4.9), cut down to where it happened: the
 * cause and the names of functions and libraries. A crash of native code comes in Android's own form,
 * `tombstone.proto`, and that also holds pieces of the app's memory and of the phone's log. So only the
 * fields named here are ever read out of it.
 */
import type { Trace } from '../world/frameTimes';

const FRAMES = 60, CAUSE_CHARS = 300;

type Value = number | Uint8Array;
/** The fields of a message, by number. A text that ends in the middle gives what came before. */
function* fieldsOf(bytes: Uint8Array): Generator<[no: number, value: Value]> {
  let at = 0;
  const number = () => {
    let out = 0, scale = 1;
    for (;;) {
      if (at >= bytes.length) return null;
      const b = bytes[at++];
      out += (b & 127) * scale;
      if (b < 128) return out;
      scale *= 128;
    }
  };
  while (at < bytes.length) {
    const tag = number();
    if (tag === null) return;
    const no = Math.floor(tag / 8), kind = tag % 8;
    if (kind === 0) {
      const value = number();
      if (value === null) return;
      yield [no, value];
    } else {
      const long = kind === 1 ? 8 : kind === 5 ? 4 : kind === 2 ? number() : null;
      if (long === null || at + long > bytes.length) return;
      if (kind === 2) yield [no, bytes.subarray(at, at + long)];
      at += long;
    }
  }
}
const decoder = new TextDecoder();
/** The last value of each of these fields; a message says nothing of what is empty. */
function read(bytes: Value | undefined) {
  const all = new Map(bytes instanceof Uint8Array ? fieldsOf(bytes) : []);
  return {
    number: (no: number) => { const v = all.get(no); return typeof v === 'number' ? v : 0; },
    text: (no: number) => { const v = all.get(no); return v instanceof Uint8Array ? decoder.decode(v).replace(/\s+/g, ' ').trim() : ''; },
    bytes: (no: number) => all.get(no),
  };
}
const fileOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

function crashLines(bytes: Uint8Array): string[] {
  const all = [...fieldsOf(bytes)], one = (no: number) => all.find(([n]) => n === no)?.[1];
  const signal = read(one(10)), tid = one(6), out: string[] = [];
  if (signal.text(2)) out.push(`${signal.text(2)}${signal.text(4) ? ` (${signal.text(4)})` : ''}`);
  for (const [no, value] of all) if (no === 15) out.push(`cause: ${read(value).text(1).slice(0, CAUSE_CHARS)}`);
  const abort = one(14);
  if (abort instanceof Uint8Array) out.push(`abort: ${decoder.decode(abort).replace(/\s+/g, ' ').trim().slice(0, CAUSE_CHARS)}`);
  const thread = all.map(([no, value]) => (no === 16 ? read(value) : null)).find((t) => t && t.number(1) === tid)?.bytes(2);
  if (!(thread instanceof Uint8Array)) return out;
  out.push(`thread: ${read(thread).text(2)}`);
  const frames = [...fieldsOf(thread)].filter(([no]) => no === 4).slice(0, FRAMES);
  frames.forEach(([, value], i) => {
    const frame = read(value), name = frame.text(4);
    out.push(`#${String(i).padStart(2, '0')} ${fileOf(frame.text(6)) || '?'} ${name ? `${name}+${frame.number(5)}` : `0x${frame.number(1).toString(16)}`}`);
  });
  return out;
}

/** The threads that keep the app from answering: the one of the screen, and React Native's. */
const OURS = /^"(main|mqt_[^"]*)"/;
const FRAME = /^\s*(at [\w$.<>/-]+(\([^)]*\))?|native: #\d+ pc \S+ .*|- (waiting|locked|sleeping|parking)[^(]*)/;
function stopLines(text: string): string[] {
  const out: string[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const [first, ...rest] = block.replace(/^\s*\n/, '').split('\n');
    const name = OURS.exec(first)?.[1];
    if (!name) continue;
    out.push(`thread: ${name}, ${first.trim().split(/\s+/).at(-1)}`);
    for (const line of rest.filter((l) => FRAME.test(l)).slice(0, FRAMES)) {
      const native = /native: #(\d+) pc (\S+)\s+(\S+)(?: \((.*?)\))?/.exec(line);
      out.push(native ? `#${native[1]} ${fileOf(native[3])} ${native[4] && !native[4].startsWith('BuildId') ? native[4] : `0x${native[2].replace(/^0+/, '')}`}` : FRAME.exec(line)![1].trim());
    }
  }
  return out;
}

export function traceLines({ crash, data }: Trace): string[] {
  try {
    return crash ? crashLines(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))) : stopLines(data);
  } catch {
    return [];
  }
}
