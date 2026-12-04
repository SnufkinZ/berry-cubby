import { computed, readonly, shallowRef, type ShallowRef, type ComputedRef } from '@vue/reactivity';
import { dataLimits } from '../../protocol/persistence';
import type { Turn } from '../types';
import { DataError, fieldsFor, isObject, specsOf, typesWith, type Bindings, type Types, type DataManifest, type Query, type Results, type Subscription, type TypeName, type Write } from '../../data/schema';
import { grant } from '../../data/permissions';

type Source = Query | (() => Query | null);
type Slot = {
  signature(): string;
  value: ShallowRef<Results[string] | undefined>;
  accepted: ShallowRef<string>;
  view: ComputedRef<unknown>;
  id: string;
};
export class GuestData {
  private slots = new Set<Slot>();
  private renderRecords = new Map<string, Slot>();
  private rendered?: Set<string>;
  private nextId = 0;
  private last = '[]';
  private turn!: Turn;
  private writes: Write[] = [];
  private inserted = 0;
  private failure?: Error;
  get limitFailure() { return this.failure instanceof DataError && this.failure.code === 'data_limit'; }
  /** Built-in types and the ones the room is bound to; the host knows the rest and checks every write again. */
  private types: Types;
  constructor(private manifest?: DataManifest, own?: Bindings) {
    this.types = typesWith(specsOf(own));
  }
  /** Checks what the guest knows of the type; fields it does not know go to the host. */
  private fields(type: TypeName, input: unknown, insert: boolean) {
    if (this.types(type)) return fieldsFor(type, input, insert, this.types, true);
    if (!isObject(input)) throw new DataError('data_rejected', 'Expected record fields');
    return { ...input } as Write extends { fields: infer F } ? F : never;
  }

  begin(turn: Turn) {
    this.turn = turn;
    this.inserted = 0;
    this.writes = [];
    this.failure = undefined;
    for (const slot of this.slots) {
      if (turn.data && Object.hasOwn(turn.data, slot.id)) slot.value.value = turn.data[slot.id];
    }
  }
  private subscribe(source: Source) {
    if (this.slots.size >= dataLimits.subscriptions) {
      this.failure = new DataError('data_limit', 'Too many subscriptions');
      throw this.failure;
    }
    const key = computed(() => JSON.stringify(typeof source === 'function' ? source() : source));
    const value = shallowRef<Results[string]>();
    const accepted = shallowRef('');
    const view = computed(() => key.value === accepted.value && value.value !== undefined
      ? (value.value === null ? null : readonly(value.value)) : undefined);
    const slot = { signature: () => key.value, value, accepted, view, id: '' };
    this.slots.add(slot);
    return slot;
  }
  beginRender() { this.rendered = new Set(); }
  endRender() {
    for (const [key, slot] of this.renderRecords) if (!this.rendered!.has(key)) {
      this.slots.delete(slot);
      this.renderRecords.delete(key);
    }
    this.rendered = undefined;
  }
  readonly api = {
    useQuery: (source: Source) => this.subscribe(source).view,
    useRecord: (type: TypeName, source: string | (() => string | null)) => {
      if (this.rendered && typeof source === 'string') {
        const key = JSON.stringify([type, source]);
        this.rendered.add(key);
        let slot = this.renderRecords.get(key);
        if (!slot) { slot = this.subscribe({ type, id: source }); this.renderRecords.set(key, slot); }
        return slot.view;
      }
      return this.subscribe(() => {
        const id = typeof source === 'function' ? source() : source;
        return id === null ? null : { type, id };
      }).view;
    },
    db: {
      insert: (type: TypeName, fields: unknown) => {
        const id = this.turn.idBase + '-' + (++this.inserted);
        const values = this.write(type, id, 'insert', fields);
        return { ...values, id, type, owner: 'user', createdAt: this.turn.now, updatedAt: this.turn.now };
      },
      update: (type: TypeName, id: string, fields: unknown) => { this.write(type, id, 'update', fields); },
      remove: (type: TypeName, id: string) => { this.write(type, id, 'remove'); },
    },
  };
  private write(type: TypeName, id: string, op: Write['op'], fields?: unknown) {
    try {
      const t = this.turn;
      if (t.kind !== 'message' || t.reconstructing || !['event','input'].includes(t.msg.type)) throw new Error('Only user input may write records');
      grant(this.manifest, type, true);
      if (!id || typeof id !== 'string') throw new Error('Expected record id');
      if (this.writes.length >= dataLimits.writes) throw new DataError('data_limit', 'Too many writes');
      if (op === 'insert') {
        const values = this.fields(type, fields, true) as Extract<Write, { op: 'insert' }>['fields'];
        this.writes.push({ op, type, id, fields: values });
        return values;
      }
      this.writes.push(op === 'remove' ? { op, type, id } : { op, type, id, fields: this.fields(type, fields, false) });
    } catch (e) { this.failure = e as Error; throw e; }
  }
  effects() {
    if (this.failure) throw this.failure;
    const subscriptions: Subscription[] = [];
    for (const slot of this.slots) {
      const key = slot.signature();
      if (key !== slot.accepted.value) {
        slot.id = 'q' + ++this.nextId;
        slot.value.value = undefined;
        slot.accepted.value = key;
      }
      if (key !== 'null') subscriptions.push({ id: slot.id, query: JSON.parse(key) });
    }
    const signature = JSON.stringify(subscriptions);
    const changed = signature !== this.last;
    this.last = signature;
    return { ...(changed ? { subscriptions } : {}), ...(this.writes.length ? { writes: this.writes } : {}) };
  }
}

