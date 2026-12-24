import { DataError, reject, type Results, type Subscription, type TypeName } from '../../data/schema';
import { grant } from '../../data/permissions';
import type { DataStore } from '../../data/store';
import { dataLimits } from '../../protocol/persistence';
import type { RoomPackage } from '../types';

/** The host owns the active query descriptions and reads them at delivery time. */
export class Subscriptions {
  private entries = new Map<string, { query: Subscription['query']; signature: string; delivered?: string; dirty?: 'query' | 'write' }>();
  constructor(private store: DataStore, private pkg: RoomPackage) {}
  validate(list?: Subscription[]) {
    if (!list) return;
    if (list.length > dataLimits.subscriptions) throw new DataError('data_limit', 'Too many subscriptions');
    const ids = new Set<string>();
    for (const { id, query } of list) {
      if (!id || ids.has(id)) reject('Invalid subscription id');
      ids.add(id);
      grant(this.pkg.data, query.type, false);
      this.store.checkQuery(this.pkg, query);
    }
  }
  adopt(list?: Subscription[]) {
    if (!list) return;
    const next: typeof this.entries = new Map();
    for (const { id, query } of list) {
      const signature = JSON.stringify(query);
      const old = this.entries.get(id);
      next.set(id, old?.signature === signature ? old : { query, signature, dirty: 'query' });
    }
    this.entries = next;
  }
  /** The ids of the types that are read now. */
  types(): Set<TypeName> {
    return this.store.typeIds(this.pkg, [...this.entries.values()].map(e => e.query.type));
  }
  /** `types`: the ids of the types that changed. */
  invalidate(types: Set<TypeName>) {
    let matched = false;
    const view = this.store.view(this.pkg);
    for (const entry of this.entries.values()) {
      if (types.has(view[entry.query.type]?.id ?? entry.query.type)) {
        entry.dirty = 'write';
        matched = true;
      }
    }
    return matched;
  }
  get pendingWrite() { return [...this.entries.values()].some(e => e.dirty === 'write'); }
  get pending() { return [...this.entries.values()].some(e => e.dirty); }
  read(): Results {
    const data: Results = {};
    for (const [id, entry] of this.entries) {
      if (!entry.dirty) continue;
      const result = this.store.query(this.pkg, entry.query);
      const signature = JSON.stringify(result);
      if (entry.delivered !== signature) data[id] = result;
      entry.delivered = signature;
      entry.dirty = undefined;
    }
    return data;
  }
}

