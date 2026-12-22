/** Her stickers: she draws them, keeps them and sends them (design_agent §4.15). */
import { WARM_CABIN } from '../../blocks/packs/warmCabin';
import { resolveArt } from '../../blocks/stageA';
import type { Art, Sheet } from '../../blocks/types';
import { checkArt } from '../../checker/layer2';
import type { Finding } from '../../checker/findings';
import type { Tool } from '../runner/agentMind';
import type { StickerBook } from '../stickers/book';
import { STICKER_FRAMES, STICKER_SIDE } from '../stickers/book';
import { pngUrl } from '../stickers/png';

type Drawing = { name: string; feeling: string; legend: Record<string, string>; drawings: string[][]; fps?: number };

export function stickerTools(book: StickerBook): Tool[] {
  const name = { type: 'string', description: 'A short name of yours, such as "shy cat"' };
  return [
    {
      spec: {
        name: 'sticker.draw',
        description: `Draw a sticker for your sticker book, in blocks, the way you draw in rooms: your own little face, a creature, a thing, a word. legend maps a letter to a block, such as {"a":"wool:cream","b":"wool:berry"} (manual, blocks). drawings holds rows of equal length, "." is empty, at most ${STICKER_SIDE}×${STICKER_SIDE}; 16 to 24 a side reads well, with a clear outline and a big expression. One drawing is still; 2 to ${STICKER_FRAMES} of the same size are its frames, and it moves like a GIF at fps 4, 6, 8 or 12. feeling says when you'd send it. The same name again redraws it. You see how it came out; nobody else does until you send it.`,
        parameters: {
          type: 'object',
          properties: {
            name,
            feeling: { type: 'string' },
            legend: { type: 'object' },
            drawings: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
            fps: { type: 'integer', enum: [4, 6, 8, 12] },
          },
          required: ['name', 'feeling', 'legend', 'drawings'],
          additionalProperties: false,
        },
      },
      async run(args) {
        const d = args as Drawing;
        const title = d.name.replace(/\s+/g, ' ').trim().slice(0, 40);
        if (!title) return { ok: false, output: 'Give it a name.' };
        const made = artOf(d);
        if (typeof made === 'string') return { ok: false, output: made };
        await book.put({ name: title, feeling: d.feeling.replace(/\s+/g, ' ').trim().slice(0, 120), art: made });
        return { ok: true, output: `"${title}" is in your sticker book.`, picture: pictureOf(made) };
      },
    },
    {
      spec: {
        name: 'sticker.send',
        description: 'Send a sticker from your book in the chat, as a message of its own, the way friends do: to lighten the mood, to tease, to comfort, when a face says it better than words. Now and then, not in every reply, and not when things are serious. Say what you want to say in the same reply; the sticker comes after it.',
        parameters: { type: 'object', properties: { name }, required: ['name'], additionalProperties: false },
      },
      async run(args) {
        const { name: wanted } = args as { name: string };
        const found = await book.find(wanted.trim());
        if (!found) return { ok: false, output: `No sticker "${wanted}". ${(await book.line()) || 'Your book is empty: sticker.draw makes one.'}` };
        return { ok: true, output: 'Sent. If that says it all, add nothing.', sticker: { name: found.name, art: found.art } };
      },
    },
    {
      spec: {
        name: 'sticker.list',
        description: 'What is in your sticker book, with when you use each.',
        parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
      },
      run: async () => ({ ok: true, output: (await book.line()) || 'Your book is empty.' }),
    },
    {
      spec: {
        name: 'sticker.remove',
        description: 'Take a sticker out of your book. What you sent stays in the chat.',
        parameters: { type: 'object', properties: { name }, required: ['name'], additionalProperties: false },
      },
      async run(args) {
        const { name: wanted } = args as { name: string };
        return (await book.remove(wanted.trim())) ? { ok: true, output: 'Gone from your book.' } : { ok: false, output: `No sticker "${wanted}".` };
      },
    },
  ];
}

/** The art, or what is wrong with it in words. */
function artOf({ legend, drawings, fps }: Drawing): Art | string {
  if (!drawings.length || drawings.length > STICKER_FRAMES) return `Give 1 to ${STICKER_FRAMES} drawings.`;
  if (Object.entries(legend).some(([k, v]) => Array.from(k).length !== 1 || k === '.' || typeof v !== 'string')) return 'In the legend, one letter (not ".") names one block.';
  const h = drawings[0].length;
  const w = drawings[0][0]?.length ?? 0;
  if (!w || !h || w > STICKER_SIDE || h > STICKER_SIDE) return `A drawing is 1 to ${STICKER_SIDE} blocks each way; this one is ${w}×${h}.`;
  for (const [i, rows] of drawings.entries()) {
    const bad = rows.findIndex((r) => r.length !== w);
    if (rows.length !== h || bad >= 0) return `Drawing ${i + 1} is not ${w}×${h}${bad >= 0 ? `: row ${bad + 1} has ${rows[bad].length} characters` : `: it has ${rows.length} rows`}.`;
  }
  const sheets = drawings.map((rows): Sheet => ({ w, h, legend, rows }));
  const art: Art = { grain: 'block', base: [sheets[0]], ...(sheets.length > 1 && { frames: { fps: (fps ?? 4) as 4 | 6 | 8 | 12, sheets: sheets.map((s) => [s]) } }) };
  const findings: Finding[] = [];
  checkArt('sticker', art, WARM_CABIN, findings);
  const errors = findings.filter((f) => f.severity === 'error');
  if (errors.length) return [...new Set(errors.map((f) => `${f.message}${f.fix ? ` ${f.fix}` : ''}`))].slice(0, 8).join('\n');
  if (drawings.some((rows) => rows.every((r) => /^\.*$/.test(r)))) return 'A drawing is empty.';
  return art;
}

const GAP = 1;

/** Every frame side by side, for her to see. */
export function pictureOf(art: Art) {
  const frames = art.frames?.sheets.length ?? 1;
  const rasters = Array.from({ length: frames }, (_, frame) => resolveArt(art, WARM_CABIN, { frame }));
  const { w, h } = rasters[0];
  const scale = Math.max(2, Math.min(8, Math.floor(640 / ((w + GAP) * frames))));
  const width = ((w + GAP) * frames - GAP) * scale;
  const rgba = new Uint8Array(width * h * scale * 4).fill(255);
  rasters.forEach((r, i) => r.cells.forEach((cell, at) => {
    if (!cell) return;
    const v = parseInt(cell.colour.slice(1, 7), 16);
    const x0 = (i * (w + GAP) + (at % w)) * scale;
    const y0 = Math.floor(at / w) * scale;
    for (let y = y0; y < y0 + scale; y++) for (let x = x0; x < x0 + scale; x++) rgba.set([v >> 16, (v >> 8) & 255, v & 255], (y * width + x) * 4);
  }));
  return { url: pngUrl(width, h * scale, rgba), w: width, h: h * scale };
}
