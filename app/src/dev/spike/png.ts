import { palette, type Piece } from './workload';

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  return byte;
});

function chunk(target: Uint8Array, offset: number, name: string, content: Uint8Array) {
  const view = new DataView(target.buffer);
  view.setUint32(offset, content.length);
  for (let i = 0; i < 4; i++) target[offset + 4 + i] = name.charCodeAt(i);
  target.set(content, offset + 8);
  const end = offset + 8 + content.length;
  let crc = 0xffffffff;
  for (let i = offset + 4; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ target[i]) & 255];
  view.setUint32(end, crc ^ 0xffffffff);
  return end + 4;
}

const colors = Uint8Array.from(palette.flatMap(rgba => [rgba >>> 24, rgba >>> 16, rgba >>> 8]));
const opacity = Uint8Array.from(palette.map(rgba => rgba & 255));
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Indexed PNG with one stored DEFLATE block. The largest sheet is under 64 KiB. */
export function pngUri({ w, h, cells }: Piece) {
  const stride = w + 1;
  const length = h * stride;
  if (length > 65535) throw new Error('PNG sheet exceeds one stored block');
  const data = new Uint8Array(7 + length + 4);
  data.set([0x78, 0x01, 0x01, length & 255, length >>> 8, ~length & 255, (~length >>> 8) & 255]);
  for (let y = 0; y < h; y++) data.set(cells.subarray(y * w, (y + 1) * w), 8 + y * stride);
  let a = 1;
  let b = 0;
  for (let i = 7; i < 7 + length; i++) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  new DataView(data.buffer).setUint32(7 + length, (b << 16) | a);

  const header = new Uint8Array(13);
  const layout = new DataView(header.buffer);
  layout.setUint32(0, w);
  layout.setUint32(4, h);
  header.set([8, 3], 8);
  const png = new Uint8Array(8 + 5 * 12 + header.length + colors.length + opacity.length + data.length);
  png.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let offset = chunk(png, 8, 'IHDR', header);
  offset = chunk(png, offset, 'PLTE', colors);
  offset = chunk(png, offset, 'tRNS', opacity);
  offset = chunk(png, offset, 'IDAT', data);
  chunk(png, offset, 'IEND', new Uint8Array());

  let result = 'data:image/png;base64,';
  for (let i = 0; i < png.length; i += 3) {
    const n = (png[i] << 16) | ((png[i + 1] ?? 0) << 8) | (png[i + 2] ?? 0);
    result += alphabet[n >>> 18] + alphabet[(n >>> 12) & 63]
      + (i + 1 < png.length ? alphabet[(n >>> 6) & 63] : '=') + (i + 2 < png.length ? alphabet[n & 63] : '=');
  }
  return result;
}
