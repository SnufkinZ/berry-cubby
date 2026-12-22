/** A moving picture without what is written beside it: comments, camera data, the place it was taken. Null when it cannot be read through. */
const text = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** How often a GIF plays; every other application block is data about it. */
const LOOPS = ['NETSCAPE2.0', 'ANIMEXTS1.0'];

export function cleanGif(b: Uint8Array): Uint8Array | null {
  const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  /** Past the data blocks from `at`, or past the end when they are broken off. */
  const skip = (at: number) => {
    while (at < b.length && b[at]) at += b[at] + 1;
    return at + 1;
  };
  let at = 13 + table(b[10]);
  const kept = [b.subarray(0, at)];
  while (at < b.length) {
    if (b[at] === 0x3b) return join([...kept, b.subarray(at, at + 1)]);
    const from = at;
    let keep = true;
    if (b[at] === 0x21) {
      const label = b[at + 1];
      keep = label === 0xf9 || label === 0x01 || (label === 0xff && LOOPS.includes(text(b, at + 3, 11)));
      at = skip(at + 2);
    } else if (b[at] === 0x2c) at = skip(at + 10 + table(b[at + 9]) + 1);
    else return null;
    if (keep) kept.push(b.subarray(from, at));
  }
  return null;
}

const WEBP_PARTS = ['VP8X', 'ICCP', 'ANIM', 'ANMF', 'ALPH', 'VP8 ', 'VP8L'];

export function cleanWebp(b: Uint8Array): Uint8Array | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const kept: Uint8Array[] = [];
  for (let at = 12; at + 8 <= b.length;) {
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (at + 8 + size > b.length) return null;
    const name = text(b, at, 4);
    if (WEBP_PARTS.includes(name)) {
      const part = b.slice(at, end);
      // It no longer says that camera data (8) or XMP (4) follows.
      if (name === 'VP8X') part[8] &= ~0x0c;
      kept.push(part);
    }
    at = end;
  }
  if (!kept.length) return null;
  const out = join([b.slice(0, 12), ...kept]);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}
