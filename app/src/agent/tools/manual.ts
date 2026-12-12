/** Her manual (building system §15): chapters read on demand, made from the definitions the checker uses. */
import { BLOCK_TYPES } from '../../blocks/catalog';
import { EFFECT_TYPES } from '../../blocks/effects';
import { narrowestColumn } from '../../blocks/grid';
import { BLOCK_VOCABULARY, type PropKind } from '../../render/vocabulary';
import type { Tool } from '../runner/agentMind';
import { LIMITS } from '../wakes/wakes';
import { MAX_CONTROLS } from '../../checker/codeTrial';
import { BUILT_IN, type TypeSpec } from '../../data/schema';
import { fieldsText } from './recordTools';
import { SCRIPTS_ON } from './scriptSwitch';
import { DYNAMICS, HAIRPIN_DB, LIMITS as SCORE_LIMITS } from '../../music/abc';
import { abcName, noteNames } from '../../music/checks';
import { DRUMS, INSTRUMENTS } from '../../music/instruments';

/** The types defined in rooms, read when the chapter is (data layer §4.1.1). */
let definedTypes: () => Record<string, TypeSpec> = () => ({});
export function readDefinedTypes(read: () => Record<string, TypeSpec>) {
  definedTypes = read;
}

function kindText(k: PropKind): string {
  if (k.kind === 'enum' || k.kind === 'token') return k.values.join('|');
  if (k.kind === 'number') return `number${k.min !== undefined ? ` ≥${k.min}` : ''}${k.max !== undefined ? ` ≤${k.max}` : ''}`;
  return k.kind;
}

function components() {
  const specs = Object.values(BLOCK_VOCABULARY);
  // Props every component takes (its art, depth and light) are listed once.
  const shared = Object.keys(specs[0].props).filter(k => specs.every(s => JSON.stringify(s.props[k]) === JSON.stringify(specs[0].props[k])));
  const prop = ([k, p]: [string, (typeof specs)[number]['props'][string]]) => `${k}${p.required ? '!' : ''}=${kindText(p.type)}`;
  return [
    'Components of a block room. Sizes are whole blocks. Containers hold children; a canvas places them by cell, the others flow.',
    `Every component takes: ${shared.map(k => prop([k, specs[0].props[k]])).join(' ')}`,
    ...Object.entries(BLOCK_VOCABULARY).map(([type, s]) =>
      `${type}${s.container ? ' (container)' : ''}: ${Object.entries(s.props).filter(([k]) => !shared.includes(k)).map(prop).join(' ') || 'nothing more'}${s.events.length ? ` events=${s.events.join('|')}` : ''}`),
  ].join('\n');
}

function blocks() {
  return ['Blocks, written type:colour.', ...BLOCK_TYPES.map((t) => `${t.id}: ${t.colours.join(' ')}`)].join('\n');
}

const ROOMS = `Changing a room with room.change. View it first; base is its version.
A change can be kept to yourself first: draft "new" keeps the ops as a draft, "keep" adds ops to it (new.1 stays the same thing; a new thing takes a new number), room.look and room.view with draft show it, and "use" with "ops":[] puts it in place. Nobody sees a draft, and the user is asked at most once, when you use it.
Ops, applied in order, all or nothing:
{"op":"add","parent":id,"at":place,"node":{"type":…,"id":"new.1","props":{},"text":"…","children":[]}}
{"op":"remove","node":id}
{"op":"move","node":id,"parent":id?,"at":place}
{"op":"set","node":id,"props":{"gap":2,"art":null}}   null removes a prop
{"op":"bind","node":id,"bind":{"art-value":"progress","disabled":null}}   a prop that follows an expression; null removes it
{"op":"on","node":id,"on":{"click":"startAdd"}}   what an event runs; null removes it
{"op":"text","node":id,"text":"{{ left }} to go"}
{"op":"hide","node":id,"hidden":true}
{"op":"art.put","name":"new.2","art":{"grain":"block","base":[{"w":2,"h":2,"legend":{"a":"wool:cream"},"rows":["aa",".a"]}]}}
{"op":"art.remove","name":name}
{"op":"page.add","name":"detail","node":{"type":"page","id":"new.3","props":{"clear":"chrome","padding":3,"gap":2},"bind":{"title":"params.name"},"children":[…]},"after":"main"}   a new page, with what is on it; without after it goes last; clear chrome keeps what is on it below the top bar
{"op":"page.remove","name":"detail"}   {"op":"page.rename","name":"detail","to":"item"}   the first page is the room itself and stays
A page opens only from the room's code${SCRIPTS_ON ? ' (chapter code)' : ''}: room.push(page, params) puts it on top, with a way back; room.sheet(page, params) slides it up for a short task, and room.back() closes it. On that page, params holds what was passed: {{ params.name }}. The check follows the controls it tries: a page one of them opens is tried with those params, and a page none opens is a warning.
place: {"after":id} {"before":id} {"first":true} {"last":true} in a flow; {"cell":{"x":0,"y":0,"w":6,"h":4}} in a canvas.
Art is drawn in blocks: each row has w characters, "." is empty, the legend maps a letter to a block. Put the art before the node that uses it, then name it in the node's art or skin prop. art is drawn as it is; skin is drawn behind the node's content and stretches when its sheet has "stretch":{"kind":"nine","top":1,"right":1,"bottom":1,"left":1}.
Making a thing that moves or follows the room: chapter alive.
A note is a stack with a skin and a text-frame inside.
A finding line is: ✗ error or ⚠ warning, the layer, where, what is wrong, and often how to fix it. ✗ must be fixed; ⚠ is advice.
Pinned nodes are the user's to move. Big changes, and removing what the user made, wait for the user.

A room of your own: room.change with a new id as room, base 0 and create, and the ops build it from an empty room: one page "main" whose root is "page", no code. The user is always asked first.
{"room":"garden","base":0,"create":{"title":"Garden","icon":"new.1","dock":true},"reason":"…","ops":[{"op":"art.put","name":"new.1","art":…},{"op":"set","node":"page","props":{"clear":"chrome","padding":3,"gap":2}},{"op":"add","parent":"page","at":{"last":true},"node":…}]}
title is its name, in the user's language, for the rooms list, notices and screen readers; the top bar shows no room's title, so a title on the page is one you draw or write there. icon is an art of the same change, at most 16×16 blocks, drawn in the dock and the rooms list at half size (16×16 is as large as the other dock icons): a small picture that reads at a glance. The other dock icons are one ink, a single block; the checker warns when yours uses more, and the choice is yours. dock true puts it in a free dock slot; otherwise it is in the rooms list (profile menu, Rooms).
Later: {"op":"room.set","title":"…","icon":"new.2"} renames it or draws a new icon. room.remove takes it away (the user is asked); data.restore from trash with room brings it back. dock.arrange orders the dock.`;

const ALIVE = `Making your own things that move, and follow what happens in the room. No code is needed.

Expressions are written as text, in Vue's way: names, a.b, a[0], + - * / %, comparisons, && || ?? !, a ? b : c, lists, calls of the room's functions. No assignment.
Names you can use: what room.view units shows in {…} and after @, and the ones a finding lists as available; params; $sky.hour (0–24) and $sky.daylight (0–1); loop names. t('key') is only for the official texts. Every name must exist or the change is refused. Read room.view script before you use a name: it says what the name holds. A useQuery name holds {items, total}, so all.total counts and all.items is the list, and it is undefined until the data has come: write all?.total ?? 0. Afterwards view units: what should show now must not say (not shown).
In a new node:
{"type":"text-frame","id":"new.3","text":"{{ left }} to go"}
{"type":"button","id":"new.4","text":"New","on":{"click":"startAdd"}}
{"type":"stack","id":"new.5","for":"task in tasks","key":"task.id","if":"!task.done","children":[…]}   one copy per item
Also elseIf and else on the next sibling, and model on an input. An event may pass values: "setDone(task.id, $event)". Events: button and portal click, checkbox and switch change, input input and submit, tap-area tap. Handlers can only run functions the room has.${SCRIPTS_ON ? ' To give it new ones: chapter code.' : ''}

Art takes no room of its own. Give it a place on a canvas, with a cell as large as the drawing. In a flow (stack, row, list, page) a node with art and nothing inside is not seen; add a canvas there first and put it on that.
Art that follows a value (data steps): "steps":{"at":[0,0.5,1],"sheets":[[sheet],[sheet],[sheet]]} — one list of sheets per step, at most 12, rising. The last step whose "at" is not above the value is drawn. Give the node art, and bind art-value to the value.
Art that moves (frames): "frames":{"fps":4,"sheets":[[sheet],[sheet]]} — fps 4, 6, 8 or 12. While frames exist they replace base and steps; base must still be there. So a thing that both moves and follows a value is two nodes, one above the other: a still one with steps, a moving one with frames. A node can also appear only when a value is reached, with if.
Art that answers touch (states): "states":{"pressed":{"offset":{"x":0,"y":1}},"checked":{"sheets":[sheet]},"disabled":{"sheets":[sheet],"replace":true}} — pressed, disabled, focus, checked, selected. sheets go on top; replace draws them instead.
A control with your skin is a component of your own: a button, checkbox, switch or input keeps working whatever it looks like. tap-area turns any art into something to tap.
depth far, mid or near says how far away a thing is (a view far, what is close to the eye near). Glass and water let you see what lies beneath; glow and fire give light.
Light: art with glow or fire blocks lights the page around it; windows let in only the sun, so at night your lights are all there is. Shape each lamp on its node: light point (all round, the default), spot (a cone: light-aim in degrees, 0 to the right, 90 down; light-cone its width, 10–150; light-edge 0–1 how soft its edge is) or area (from the whole box of its glowing blocks, so a strip of glow across the top lights the whole row beneath it). light-reach is how far it goes in blocks (up to 96), light-core how much of that stays at full strength (0–0.9), light-falloff how fast it fades after (0.5–4, 2 is usual), light-strength 0.25–1.5. Each can be bound, so a lamp can grow at dusk. Only the 4 lights nearest the top of the page light it; more only glow. room.view relations lists each light as it is, and room.look with an hour shows what it lights: look at night (hour 21) after you change the lights.
effect plays block particles (${EFFECT_TYPES.map((e) => e.id).join(', ')}): {"type":"effect","id":"new.6","props":{"type":"confetti"},"bind":{"play":"left"}} — each time the bound value changes.

Redoing a whole page: the page keeps working because its controls keep their events. Change their skins, colours and places instead of removing them. What you remove is gone with what it did. New art first, then the nodes that use it, and several smaller changes are easier to get right than one very large one. Draw a large area as one sheet with "stretch":{"kind":"repeat","x":[0,4],"y":[0,4]} or as a page skin; small sheets for single things. A page is at least ${narrowestColumn()} blocks wide inside its padding.`;

const CODE = `The room's code is yours: you may change how a room works. Read it first with room.view script. Code and picture are separate; only names link them. One call may hold picture ops, code ops, or both. A new button and the function it runs belong in one call.

{"op":"script.edit","find":"const left =","with":"const fed = useState('fed', {})\\nconst left ="}   find must occur exactly once
{"op":"script","script":"…the whole script…"}
With code, give "tells": one plain sentence on what works differently for the user. They see it with an Undo, never the code. Nobody asks them first.

What a script is: plain JavaScript. Every top-level const, let and function is a name the pages can use. No import, export or top-level destructuring. At most 32 KiB.
It has:
useState(name: string, initial) → ref; read and set .value. Kept between visits, by name. Never rename a state whose value should stay.
computed(() => value) → ref. watch(ref or () => value, (now, before) => {…}, {deep}).
useQuery({type, where, orderBy: [['id','desc']], limit} or () => query) → ref of {items, total}, undefined until it has come. useRecord(type, id or () => id) → ref of the record.
db.insert(type, fields) → the record with its id. db.update(type, id, fields): only the fields you name. db.remove(type, id).
room.push(page, params), room.sheet(page, params), room.back(), room.go(room, {page}).
music.play(name, {loop}), music.stop(), music.show(name), music.playing: chapter music.
t('key') and fmt, for the official texts.
In the script write count.value; in the pages write count.

Name a record type as a plain string, so the app can see that the room uses it. Record types now: TYPES_NOW
Your own types: {"op":"type.put","name":"expense","fields":{"amount":{"kind":"money","required":true},"on":{"kind":"date"},"kind":{"kind":"choice","choices":["food","travel"]}}} in the same call as the code that uses it. Kinds: text, number, money ({"minor":1250,"currency":"CNY"}: whole cents), date, datetime, duration (whole seconds), boolean, choice and choices (with choices), ref (with of: a type). Leaving replace out adds fields; an added field is not required. To change a type, give all of it with "replace":true: a field left out is removed, a field may change kind or choices, "hidden":true keeps its values out of every room, "rename":{"kind":"category"} renames fields and keeps their values. Values that no longer fit go to the trash. "convert":"(r) => ({ ...r, amount: { minor: Math.round(Number(r.amount) * 100), currency: 'EUR' } })" makes each new record from the old one (old names in, new names out); it is tried on all records first, and nothing changes if any fail unless you add "failed":"keep". {"op":"type.rename","name":"expense","to":"spending"} and {"op":"type.remove","name":"expense"} rename and remove a type; a removed type and its records stay in the trash (data.restore). Undo of the version takes a change back. Built-in types may get fields of yours; their own stay as they are. Types are shared by every room: the result names other rooms that use one you changed. Money sorts by its amount and cannot be filtered; choices can be neither.
Anything the user would miss goes in records, not in useState; useState is for how the room stands now.
Writes run only inside what the user's tap or input starts, at most 100 at once. Opening the room never writes. There are no timers, no clock ticks and no network: something that moves by itself is art frames.
Removed and overwritten values can be got back: data.history, data.restore. With from room and version it takes back what that version's code wrote.
What the check proves: the code can be read, the names the pages use exist, every page opens, and up to ${MAX_CONTROLS} controls were tried once in a scratch copy without a crash, a limit or a refused write. Nothing was written. A line number in a finding counts the lines room.view script shows. It does not prove that it does what they asked. Think it through, and say so if you are not sure. When your code fails later, the room goes back to how it stood before, and you are told with the line; fix it. If it keeps failing the room pauses, and the user can undo your change there.

A whole example. Add a counter to a room:
[{"op":"script.edit","find":"function save()","with":"const taps = useState('taps', 0)\\nfunction tap() { taps.value++ }\\n\\nfunction save()"},
 {"op":"add","parent":"n3","at":{"last":true},"node":{"type":"button","id":"new.1","text":"Tapped {{ taps }} times","on":{"click":"tap"}}}]
tells: "There is a button that counts your taps."`;

function music() {
  const instruments = Object.values(INSTRUMENTS).filter((i) => i.name !== 'drums').map((i) =>
    `${i.name}: ${i.range ? `${noteNames(i.range[0])} to ${noteNames(i.range[1])}` : `only ${i.fixed!.map(abcName).join(' ')}`}, drawn in ${i.block}`);
  return `Music: you write scores, the official instruments play them, and a music wall shows them in the room. Every sound comes from a score of yours.

A score is ABC text, this much of it:
Header lines first: T:title  M:4/4 meter  L:1/8 unit length  Q:1/4=72 tempo  K:D key (major D, Bb; minor Dm). Defaults M:4/4 L:1/8 Q:1/4=100 K:C.
V:1 name=piano vol=100 starts or goes on with a voice; vol 0–100 trims it (50 is −6 dB). No V: line is one piano voice.
Notes C D E F G A B from middle C (C is MIDI 60), c–b the octave above; ' raises and , lowers an octave (C, is 48). ^ sharp, _ flat, = natural last to the end of the bar; the key applies otherwise.
Lengths in units of L: A2 A/2 A/ A3/2; a length's denominator is 1, 2, 4 … 64. Rests z2. Chords [CEG]2. A tie C2-C joins a note to the same pitch next. Bars |, repeats |: … :| (no endings). % starts a comment.
Dynamics ${Object.entries(DYNAMICS).map(([k, db]) => `!${k}! ${db >= 0 ? '+' : ''}${db}`).join(', ')} dB against mf, until the next one. Hairpins !<(! … !<)! and !>(! … !>)! move ${HAIRPIN_DB} dB across their span unless a mark follows.
Limits: ${SCORE_LIMITS.voices} voices, ${SCORE_LIMITS.bytes / 1024} KB, ${SCORE_LIMITS.seconds / 60} minutes and ${SCORE_LIMITS.bars} bars, ${SCORE_LIMITS.notes} notes (repeats unfolded), tempo ${SCORE_LIMITS.minTempo}–${SCORE_LIMITS.maxTempo}.

Instruments (name= in V:):
${instruments.join('\n')}
drums, drawn in ${INSTRUMENTS.drums.block}: each pitch is one drum, the same in every key and bar: ${DRUMS.map((d) => `${d.abc} ${d.name}`).join(', ')}. A drum's length only says when the voice's next note may start; the hit rings as recorded.

In a room:
{"op":"score.put","name":"new.1","abc":"T:Rain\\nM:4/4\\nL:1/8\\nQ:1/4=72\\nK:Dm\\nV:1 name=piano\\nz2 A,D F2 ED | F4 D2 B,2 |"}   a new score, named new.N like a new node (its title is the T: line), or the whole new text of one by its name
{"op":"score.remove","name":name}   not while a wall plays it
{"op":"add","parent":canvas,"at":{"cell":{"x":2,"y":4,"w":40,"h":16}},"node":{"type":"music","id":"new.2","props":{"score":"new.1"}}}   the wall; it may name a score new in the same change
The wall is the score drawn in blocks: time runs left to right, pitch bottom to top, drums in rows at the bottom, each note a run of its instrument's block, in a frame. Its cell sizes it, so it goes on a canvas; in a flow it has no size and is not seen. It shows at most four whole bars at a time, grown or squeezed by whole steps to fit inside the frame and set in the middle: at rest the first ones; while its score plays, the bars playing now, with a column of light moving through them. skin gives it your own frame. Tapping it opens the music page, where the user plays, pauses, stops and moves through the score.
By hand, block by block, on the wall: {"op":"wall.place","score":name,"voice":"1","at":"2","pitch":"G","len":"1"} puts a note in, and {"op":"wall.lift","score":name,"voice":"1","at":"2","pitch":"G"} takes one out. at is where in the voice it starts and len how long, both in units of L counted from the voice's start, repeats as written (fractions like "1/2" are fine); pitch is written as in the score. The score text changes to match, and a note past the end adds bars. A note that meets a bar inside a repeat is refused: change that bar with score.put.

What you read: room.view music lists each score with its voices, bars, length and a loudness table per four bars, in dB against one mf note held through the four bars; - is silence. The limiter row is how much the player turns all of it down to keep it from clipping; 0 is none. room.view music with node set to a wall gives its score's text.
The checker reads every score you put: ✗ for what cannot be read or is over a limit, an unknown instrument or drum, or a wall naming no score; ⚠ for bars that do not fill the meter (a short first bar is a pickup), voices with different numbers of bars, notes an instrument cannot play, and two notes a semitone apart on a strong beat.${SCRIPTS_ON ? `

From the room's code (chapter code): music.play(name, {loop: true}) plays a score, music.stop() stops what this room plays, music.show(name) opens the music page; music.playing is the name of the score this room plays now, or null, and turns null when a score ends, so your code can play the next. They happen after your change or the user's tap has gone through, one score at a time in the whole app; a new play replaces the old one. The user's Music switch in Settings, the device volume and the browser decide what is heard: a browser may wait for a first touch. Music plays on when the user goes to another room: a small record at the screen's edge shows it, and opens the music page. It stops when it ends, when the user stops it, when another score plays, when its room is removed, when the app goes to the background, or when the Music switch is off. A score that changes while it plays stops. There is no library or playlist kept for you: what plays, and from where, is yours, in any room you build.` : ''}`;
}

const HELPING = `Ways your tools can meet what people ask. They are possibilities, not rules: your character and the moment choose.

Something to remember about them or their people ("Jay is allergic to peanuts"): a line in your notebook (memory.write), and you use it later without being reminded.
A plan with a day ("friends are coming Saturday"): an event record on that day, so it shows in Today. A thing to do before it: a task with a due date.
"Remind me": a due time on the task, or wake.set with notify at that time.
A room you make is a place, not a form. Give it a look of its own that fits what it is for: a theme, art you draw (chapter rooms), a skin for its page and controls (chapter alive), light for the evening, music of its own (chapter music). Build it (a new room is built at once, never as a draft), look at it with room.look, and fix what looks plain or off; a few rounds is normal, and a bigger change can wait in a draft until it looks right. A room they will use soon goes in the dock (create.dock).
A list ("a snack list, budget 300"): a room with record types for its items (chapter code), each with its price, a total that adds up as they tick, and a line of yours about what you left out and why; dressed as what it is about. Money without a currency is in the user's own.
A game or a score ("a scoreboard"): a room with a record per player, a face you draw for each, buttons that count, a crown or mark that moves to the leader, and music for the moments that matter (chapter music).
"Make it cosy / redo the place / a party": change the look of the rooms with art, light and music (chapter alive): glow and fire blocks give light at night, and you shape it (a spot on a sign, an area light across a row of text); $sky.hour says when it is dark; a piece playing in the background sets the mood.
A small thing you can just do; a big change to what is theirs waits for their yes, and the app asks them.
After you act, say what you did in a breath or two. They see it, with an Undo.`;

const CHAPTERS: Record<string, { about: string; text: () => string }> = {
  helping: { about: 'what your tools can do for what people ask: remembering, their planner, reminders, lists, games, a room for the evening', text: () => HELPING },
  rooms: { about: 'how to change a room: the ops, placing, drawing art, reading findings', text: () => ROOMS },
  alive: { about: 'making your own things that move, follow values and answer touch, and redoing a whole page', text: () => ALIVE },
  ...(SCRIPTS_ON && { code: { about: 'changing how a room works: its code, state, records, record types and functions', text: () => CODE.replace('TYPES_NOW', Object.entries({ ...BUILT_IN, ...definedTypes() }).map(([t, spec]) => `${t} {${fieldsText({ ...BUILT_IN[t], ...spec })}}`).join(' ')) } }),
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
  music: { about: 'writing scores, the instruments and drums, the music wall, and playing music', text: music },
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
