/** Her manual (building system §15): chapters read on demand, made from the definitions the checker uses. */
import { BLOCK_TYPES } from '../../blocks/catalog';
import { BLOCK_VOCABULARY, type PropKind } from '../../render/vocabulary';
import type { Tool } from '../runner/agentMind';
import { LIMITS } from '../wakes/wakes';

function kindText(k: PropKind): string {
  if (k.kind === 'enum' || k.kind === 'token') return k.values.join('|');
  if (k.kind === 'number') return `number${k.min !== undefined ? ` ≥${k.min}` : ''}${k.max !== undefined ? ` ≤${k.max}` : ''}`;
  return k.kind;
}

function components() {
  return [
    'Components of a block room. Sizes are whole blocks. Containers hold children; a canvas places them by cell, the others flow.',
    ...Object.entries(BLOCK_VOCABULARY).map(([type, s]) =>
      `${type}${s.container ? ' (container)' : ''}: ${Object.entries(s.props).map(([k, p]) => `${k}${p.required ? '!' : ''}=${kindText(p.type)}`).join(' ') || 'no props'}`),
  ].join('\n');
}

function blocks() {
  return ['Blocks, written type:colour.', ...BLOCK_TYPES.map((t) => `${t.id}: ${t.colours.join(' ')}`)].join('\n');
}

const ROOMS = `Changing a room with room.change. View it first; base is its version.
Ops, applied in order, all or nothing:
{"op":"add","parent":id,"at":place,"node":{"type":…,"id":"new.1","props":{},"text":"…","children":[]}}
{"op":"remove","node":id}
{"op":"move","node":id,"parent":id?,"at":place}
{"op":"set","node":id,"props":{"gap":2,"art":null}}   null removes a prop
{"op":"text","node":id,"text":"…"}
{"op":"hide","node":id,"hidden":true}
{"op":"art.put","name":"new.2","art":{"grain":"block","base":[{"w":2,"h":2,"legend":{"a":"wool:cream"},"rows":["aa",".a"]}]}}
{"op":"art.remove","name":name}
place: {"after":id} {"before":id} {"first":true} {"last":true} in a flow; {"cell":{"x":0,"y":0,"w":6,"h":4}} in a canvas.
Art is drawn in blocks: each row has w characters, "." is empty, the legend maps a letter to a block. Put the art before the node that uses it, then name it in the node's art or skin prop. art is drawn as it is; skin is drawn behind the node's content and stretches when its sheet has "stretch":{"kind":"nine","top":1,"right":1,"bottom":1,"left":1}.
A note is a stack with a skin and a text-frame inside.
A finding line is: ✗ error or ⚠ warning, the layer, where, what is wrong, and often how to fix it. ✗ must be fixed; ⚠ is advice.
Pinned nodes are the user's to move. Big changes, and removing what the user made, wait for the user.`;

const CHAPTERS: Record<string, { about: string; text: () => string }> = {
  rooms: { about: 'how to change a room: the ops, placing, drawing art, reading findings', text: () => ROOMS },
  components: { about: 'every component and its props', text: components },
  wakes: {
    about: 'how to wake yourself later, and the limits',
    text: () => `wake.set wakes you at a local time ({"at":"2026-12-04T09:00"}), or when they open a room, change a record, or have not written for some hours. Triggers fire once. A time wake may repeat daily.
Waking is a turn of your own. You may speak, act quietly, or do nothing. Changing the user's records then needs their yes.
You wake only while the app is open. A time missed by less than 12 hours comes when it opens; later ones are skipped and you are told.
notify on a time wake shows your text as a notification at that time if the app is closed. You write it now; nothing runs then. Others may see it on their lock screen. The user decides whether you may, and may set rules (quiet times, how many a day, how far apart); wake.set tells you when one blocks it. On Android it may come some minutes late.
Limits: the user sets how many self-started turns you have a day (the daily greeting counts) and how far apart they are; wake.list shows both. Also ${LIMITS.pending} pending wakes, ${LIMITS.repeating} repeating. A wake that comes too soon after the last turn of yours waits, except one the user asked for (asked: true). Wakes are dropped after ${LIMITS.daysKept} days unless you say otherwise.`,
  },
  blocks: { about: 'every block and its colours', text: blocks },
};

export const MANUAL_INDEX = `Your manual. Read a chapter with manual.read when you need it:\n${Object.entries(CHAPTERS).map(([id, c]) => `${id} — ${c.about}`).join('\n')}`;

export const manualTool: Tool = {
  spec: {
    name: 'manual.read',
    description: 'Read a chapter of your manual.',
    parameters: { type: 'object', properties: { chapter: { type: 'string', enum: Object.keys(CHAPTERS) } }, required: ['chapter'], additionalProperties: false },
  },
  async run(args) {
    return { ok: true, output: CHAPTERS[(args as { chapter: string }).chapter].text(), effort: 'medium' };
  },
};
