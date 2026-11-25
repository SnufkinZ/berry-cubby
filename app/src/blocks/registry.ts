/**
 * The official property registry (docs/ui/design_block_world.md §4.2.1).
 * Properties belong to the block type; packs and placements never set them.
 */
import type { PropValue, PropertyDef } from './types.ts';

export const REGISTRY_VERSION = 0;

export const PROPERTIES: readonly PropertyDef[] = [
  { id: 'thickness', kind: 'number', min: 0, max: 8, default: 1, status: 'active', since: 0 },
  { id: 'opacity', kind: 'enum', values: ['solid', 'glass', 'mist'], default: 'solid', status: 'active', since: 0 },
  { id: 'light', kind: 'number', min: 0, max: 8, unit: 'blocks', default: 0, status: 'active', since: 0 },
  { id: 'surface', kind: 'enum', values: ['matte', 'glossy', 'metal'], default: 'matte', status: 'active', since: 0 },
  { id: 'reflect', kind: 'bool', default: false, status: 'active', since: 0 },
  { id: 'gravity', kind: 'bool', default: false, status: 'reserved', since: 0 },
  { id: 'flammability', kind: 'number', min: 0, max: 3, default: 0, status: 'reserved', since: 0 },
  { id: 'growth', kind: 'bool', default: false, status: 'reserved', since: 0 },
  { id: 'beam', kind: 'enum', values: ['none', 'down', 'diagonal'], default: 'none', status: 'reserved', since: 0 },
];

const BY_ID = new Map(PROPERTIES.map(p => [p.id, p]));

export function propertyDef(id: string): PropertyDef | undefined {
  return BY_ID.get(id);
}

/** Whether `value` is valid for property `id`; unknown ids are invalid. */
export function validProp(id: string, value: PropValue): boolean {
  const def = BY_ID.get(id);
  if (!def) return false;
  switch (def.kind) {
    case 'bool':
      return typeof value === 'boolean';
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        (def.min === undefined || value >= def.min) &&
        (def.max === undefined || value <= def.max)
      );
    case 'enum':
      return typeof value === 'string' && (def.values ?? []).includes(value);
  }
}

/** All registry properties for a type: its own values over the defaults. Unknown ids are ignored. */
export function fullProps(own: Record<string, PropValue>): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  for (const p of PROPERTIES) out[p.id] = p.id in own ? own[p.id] : p.default;
  return out;
}

/** The properties stage B reads. */
export interface ActiveProps {
  thickness: number;
  opacity: 'solid' | 'glass' | 'mist';
  light: number;
  surface: 'matte' | 'glossy' | 'metal';
  reflect: boolean;
}

export function activeProps(own: Record<string, PropValue>): ActiveProps {
  const all = fullProps(own);
  return {
    thickness: all.thickness as number,
    opacity: all.opacity as ActiveProps['opacity'],
    light: all.light as number,
    surface: all.surface as ActiveProps['surface'],
    reflect: all.reflect as boolean,
  };
}
