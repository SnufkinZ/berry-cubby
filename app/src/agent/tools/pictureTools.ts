/** What she does with the pictures the user sends (design_agent §4.14). */
import type { PictureStore } from '../pictures/pictures';
import type { Tool } from '../runner/agentMind';

const NOTE_LIMIT = 400;

export function pictureTools(pictures: PictureStore): Tool[] {
  const id = { type: 'string', description: 'The id beside the picture, such as p_1a2b' };
  return [
    {
      images: true,
      spec: {
        name: 'picture.note',
        description: `Keep what a picture they sent shows, in a sentence or two of your own: who or what is in it, any words that matter, why they sent it. Only the last few pictures stay in front of you; of older ones you have this note, and chat.search finds it. Call it in the same reply in which you first answer a picture.`,
        parameters: { type: 'object', properties: { picture: id, text: { type: 'string' } }, required: ['picture', 'text'], additionalProperties: false },
      },
      async run(args) {
        const { picture, text } = args as { picture: string; text: string };
        const note = Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, NOTE_LIMIT).join('');
        if (!note) return { ok: false, output: 'Write what it shows.' };
        if (!(await pictures.read(picture))) return { ok: false, output: `No picture ${picture}` };
        return { ok: true, output: 'Kept. They see nothing of this.', pictured: { id: picture, text: note } };
      },
    },
    {
      images: true,
      spec: {
        name: 'picture.look',
        description: 'Look again at a picture they sent earlier, when your note of it is not enough.',
        parameters: { type: 'object', properties: { picture: id }, required: ['picture'], additionalProperties: false },
      },
      async run(args) {
        const { picture } = args as { picture: string };
        const data = await pictures.read(picture);
        if (!data) return { ok: false, output: `No picture ${picture}. They may have deleted it.` };
        return { ok: true, output: `The picture ${picture}:`, picture: { url: data.still ?? data.url, w: data.w, h: data.h } };
      },
    },
  ];
}
