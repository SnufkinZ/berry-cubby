/** Her wake tools (design_agent §4.5, §4.11). */
import { schema } from '../../data/schema';
import type { Tool } from '../runner/agentMind';
import { LIMITS, wakeLine, type WakeRequest, type Wakes } from './wakes';

const closed = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const only = (value: string) => ({ type: 'string', enum: [value] });

export function wakeTools(wakes: Wakes): Tool[] {
  return [
    {
      spec: {
        name: 'wake.set',
        description: `Wake yourself later, at a local time or when something happens. Waking starts a turn of yours without the user; you see your note. It works only while the app is open; a time missed by less than 12 hours fires when it opens. Limits: ${LIMITS.perDay} self-started turns a day, ${LIMITS.pending} pending wakes, ${LIMITS.repeating} repeating, ${LIMITS.gapMs / 60_000} minutes apart.`,
        parameters: {
          type: 'object',
          properties: {
            note: { type: 'string', minLength: 1, maxLength: 300, description: 'why, for yourself' },
            when: {
              anyOf: [
                closed({ at: { type: 'string', description: 'local time, e.g. 2026-12-04T09:00' } }),
                closed({ trigger: only('room-opened'), room: { type: 'string' } }),
                closed({ trigger: only('record-changed'), type: { type: 'string', enum: Object.keys(schema) }, id: { type: ['string', 'null'], description: 'null: any record of the type' } }),
                closed({ trigger: only('idle'), hours: { type: 'number', minimum: 1 } }),
              ],
            },
            repeat: { type: 'string', enum: ['daily'] },
            expires: { type: 'string', description: 'default: 7 days from now' },
          },
          required: ['note', 'when'],
          additionalProperties: false,
        },
      },
      async run(args) {
        const r = await wakes.set(args as WakeRequest);
        return r.ok ? { ok: true, output: `Set ${r.id}.` } : { ok: false, output: `Not set. ${r.limit}.` };
      },
    },
    {
      spec: { name: 'wake.list', description: 'Your pending wakes.', parameters: closed({}) },
      async run() {
        return { ok: true, output: (await wakes.list()).map(wakeLine).join('\n') || 'No pending wakes.' };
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
