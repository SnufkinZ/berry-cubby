/** Rules every adapter applies the same way (design_agent §4.3.4). */
import type { AdapterKind, Capability, Effort, Item, JsonSchema } from './types';

/**
 * Wire-safe tool names. Providers accept `^[a-zA-Z0-9_-]{1,64}$`; our names
 * are dotted (`room.view`). Each request builds its own two-way table from
 * its tools, so a returned name maps back exactly.
 */
export class ToolNames {
  private readonly toWire = new Map<string, string>();
  private readonly fromWire = new Map<string, string>();
  constructor(tools: { name: string }[]) {
    for (const { name } of tools) this.add(name);
  }
  private add(name: string) {
    if (this.toWire.has(name)) return;
    let wire = name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    while (this.fromWire.has(wire)) wire = wire.slice(0, 62) + '_' + this.fromWire.size;
    this.toWire.set(name, wire);
    this.fromWire.set(wire, name);
  }
  wire(name: string): string {
    this.add(name);
    return this.toWire.get(name)!;
  }
  name(wire: string): string {
    return this.fromWire.get(wire) ?? wire;
  }
}

/**
 * Reasoning is replayed only to the adapter and model that produced it.
 * Items from any other are left out of the request (the log keeps them).
 */
export function replayable(history: Item[], kind: AdapterKind, model: string, caps: Capability): Item[] {
  return history.filter(
    (item) => item.type !== 'reasoning' || (caps.reasoningReplay && item.adapter === kind && item.model === model),
  );
}

/** The model's effort for a requested level: the nearest level it accepts, never below its floor. */
export function effortFor(requested: Effort, caps: Capability): Effort | null {
  if (!caps.effort || caps.effort.length === 0) return null;
  if (caps.effort.includes(requested)) return requested;
  const order: Effort[] = ['low', 'medium', 'high'];
  const want = order.indexOf(requested);
  const accepted = caps.effort.map((level) => order.indexOf(level));
  const best = accepted.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
  return order[best];
}

/** A message's parts in order: its words, then each picture under its id. Without a picture to show, words stand for it. */
export function messageParts({ text, pictures }: Pick<Extract<Item, { type: 'message' }>, 'text' | 'pictures'>, images: boolean): ({ text: string } | { url: string })[] {
  const parts: ({ text: string } | { url: string })[] = [];
  let words = text;
  for (const p of pictures ?? []) {
    const shown = images && p.url;
    const about = shown ? '' : p.note ? `, no longer in front of you. Your note: ${p.note}` : images ? ', no longer in front of you; picture.look shows it' : '; you cannot see pictures with the model you think with now';
    words += `${words && '\n\n'}[They sent picture ${p.id}${about}]`;
    if (!shown) continue;
    parts.push({ text: words }, { url: shown });
    words = '';
  }
  return words ? [...parts, { text: words }] : parts;
}

/** Text the model sees for a failed tool output. */
export function toolOutputText({ ok, output, picture }: Pick<Extract<Item, { type: 'tool-output' }>, 'ok' | 'output' | 'picture'>, images: boolean): string {
  const gone = picture && !(images && picture.url) ? '\n[The picture is no longer here.]' : '';
  return (ok ? output : `Error: ${output}`) + gone;
}

/**
 * Makes a tool schema acceptable to strict mode: every property required,
 * and optional ones made nullable. The local validator still checks the
 * original schema, and `null` arguments are dropped before it (args.ts).
 */
export function strictSchema(schema: Record<string, unknown>): Record<string, unknown> {
  if (schema.type !== 'object' || typeof schema.properties !== 'object' || !schema.properties) {
    if (schema.type === 'array' && schema.items && typeof schema.items === 'object') {
      return { ...schema, items: strictSchema(schema.items as Record<string, unknown>) };
    }
    return schema;
  }
  const required = new Set((schema.required as string[] | undefined) ?? []);
  const properties: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema.properties as Record<string, Record<string, unknown>>)) {
    const inner = strictSchema(value);
    properties[key] = required.has(key) ? inner : nullable(inner);
  }
  return { ...schema, properties, required: Object.keys(properties), additionalProperties: false };
}

function nullable(schema: Record<string, unknown>): Record<string, unknown> {
  if (typeof schema.type === 'string') return { ...schema, type: [schema.type, 'null'], ...(schema.enum ? { enum: [...(schema.enum as unknown[]), null] } : {}) };
  return { anyOf: [schema, { type: 'null' }] };
}

/** Whether a tool's schema can be sent strictly: every object in it names all its properties. */
export function closed(schema: JsonSchema): boolean {
  if (Array.isArray(schema.anyOf)) return schema.anyOf.every((s) => closed(s as JsonSchema));
  if (schema.type === 'array') return !!schema.items && closed(schema.items as JsonSchema);
  if (schema.type !== 'object') return schema.type !== undefined;
  return schema.additionalProperties === false && !!schema.properties && Object.values(schema.properties as Record<string, JsonSchema>).every(closed);
}
