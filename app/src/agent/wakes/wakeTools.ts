/** Her wake tools (design_agent §4.5, §4.11). */
import { schema } from '../../data/schema';
import type { Tool } from '../runner/agentMind';
import { LIMITS, wakeLine, type Wake, type WakeRequest, type Wakes } from './wakes';

const closed = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const only = (value: string) => ({ type: 'string', enum: [value] });

/** `noteLine`: what becomes of a new wake's notification, in words for her. */
export function wakeTools(wakes: Wakes, noteLine?: (w: Wake) => Promise<string>): Tool[] {
  return [
    {
      spec: {
        name: 'wake.set',
        description: `Wake yourself later, at a local time or when something happens. Waking starts a turn of yours without the user; you see your note. It works only while the app is open; a time missed by less than 12 hours fires when it opens. Limits: ${LIMITS.pending} pending wakes, ${LIMITS.repeating} repeating; the user sets how many self-started turns a day and how far apart (see wake.list).`,
        parameters: {
          type: 'object',
          properties: {
            note: { type: 'string', minLength: 1, maxLength: 300, description: 'why, for yourself' },
            when: {
              anyOf: [
                closed({ at: { type: 'string', description: 'local time, e.g. 2026-12-04T09:00, or 2026-12-04T09:00:30 to the second' } }),
                closed({ trigger: only('room-opened'), room: { type: 'string' } }),
                closed({ trigger: only('record-changed'), type: { type: 'string', enum: Object.keys(schema) }, id: { type: ['string', 'null'], description: 'null: any record of the type' } }),
                closed({ trigger: only('idle'), hours: { type: 'number', minimum: 1 } }),
              ],
            },
            repeat: { type: 'string', enum: ['daily'] },
            notify: { type: 'string', minLength: 1, maxLength: 200, description: 'time wakes only: a notification to the user at that time if the app is closed. Written now, shown as it is; others may see it on their screen' },
            asked: { type: 'boolean', description: 'time wakes only: true when the user asked to be told at this time. It then comes on time, whatever the gap. Not for times of your own choosing' },
            expires: { type: 'string', description: 'default: 7 days from now' },
          },
          required: ['note', 'when'],
          additionalProperties: false,
        },
      },
      async run(args, _signal, ctx) {
        const request = args as WakeRequest;
        if (request.asked && !ctx.byMessage) return { ok: false, output: 'Not set. asked: the user did not write to you in this turn.' };
        const r = await wakes.set(request);
        if (!r.ok) return { ok: false, output: `Not set. ${r.limit}.` };
        const wake = (await wakes.list()).find((w) => w.id === r.id);
        const line = wake?.notify !== undefined && noteLine ? ` ${await noteLine(wake)}` : '';
        return { ok: true, output: `Set ${r.id}.${line}` };
      },
    },
    {
      spec: { name: 'wake.list', description: "Your pending wakes, and the user's limits.", parameters: closed({}) },
      async run() {
        const { perDay, gapMs } = wakes.limits;
        const list = (await wakes.list()).map(wakeLine).join('\n') || 'No pending wakes.';
        return { ok: true, output: `${list}\nThe user allows ${perDay} self-started turns a day, at least ${gapMs / 60_000} minutes apart.` };
      },
    },
    {
      spec: { name: 'wake.cancel', description: 'Cancel one of your wakes.', parameters: closed({ id: { type: 'string' } }) },
      async run(args) {
        return (await wakes.cancel((args as { id: string }).id)) ? { ok: true, output: 'Cancelled.' } : { ok: false, output: 'No such wake.' };
      },
    },
  ];
}
