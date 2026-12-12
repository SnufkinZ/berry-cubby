/**
 * Component vocabulary (docs/ui/design_renderer.md §4.4): every component type
 * a room may use, its props with their kinds and defaults, and its events.
 * Plain TypeScript with no React imports, so the build-time template compiler
 * (Node, type stripping) and the renderer share it.
 */
import { radius, shadow, space, TEXT_ROLES, TINTS } from '../design/tokens.ts';
import { LIGHT_FIELDS } from '../blocks/lightSpec.ts';

export type PropKind =
  | { kind: 'token'; values: readonly string[] }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'text' }
  | { kind: 'number'; min?: number; max?: number }
  | { kind: 'boolean' };

export interface PropSpec {
  type: PropKind;
  default?: string | number | boolean;
  /** The prop must be present (statically or bound). */
  required?: boolean;
}

export interface ComponentSpec {
  props: Record<string, PropSpec>;
  events: readonly string[];
  /** May contain child nodes. */
  container: boolean;
  /** Shows `text` content (label or body). */
  hasText: boolean;
  /** Tappable: its box must be at least 44×44 (§5.3). */
  control: boolean;
}

const keys = (o: object) => Object.keys(o) as readonly string[];
const tint = { kind: 'token', values: TINTS } as const;
const spaceToken = { kind: 'token', values: keys(space) } as const;
const radiusToken = { kind: 'token', values: keys(radius) } as const;
const shadowValue = { kind: 'enum', values: ['none', ...keys(shadow)] } as const;
const align = { kind: 'enum', values: ['start', 'center', 'end', 'stretch'] } as const;
const text = { kind: 'text' } as const;
const bool = { kind: 'boolean' } as const;
const INK = ['ink', 'muted', 'highlight', 'success', 'warning', 'danger', ...TINTS] as const;

export const VOCABULARY: Record<string, ComponentSpec> = {
  card: {
    props: {
      color: { type: tint },
      radius: { type: radiusToken, default: 'l' },
      padding: { type: spaceToken, default: 'm' },
      gap: { type: spaceToken, default: 's' },
      shadow: { type: shadowValue },
    },
    events: ['click'],
    container: true,
    hasText: false,
    control: false,
  },
  text: {
    props: {
      role: { type: { kind: 'enum', values: TEXT_ROLES }, default: 'body' },
      color: { type: { kind: 'enum', values: INK } },
      maxLines: { type: { kind: 'number', min: 1, max: 50 } },
      decorative: { type: bool, default: false },
      align: { type: { kind: 'enum', values: ['start', 'center', 'end'] }, default: 'start' },
    },
    events: [],
    container: false,
    hasText: true,
    control: false,
  },
  button: {
    props: {
      tone: { type: { kind: 'enum', values: ['primary', 'soft', 'ghost'] }, default: 'soft' },
      size: { type: { kind: 'enum', values: ['default', 'small'] }, default: 'default' },
      disabled: { type: bool, default: false },
    },
    events: ['click'],
    container: false,
    hasText: true,
    control: true,
  },
  input: {
    props: {
      label: { type: text, required: true },
      placeholder: { type: text },
      error: { type: text },
      kind: { type: { kind: 'enum', values: ['text', 'number', 'money'] }, default: 'text' },
      disabled: { type: bool, default: false },
      value: { type: text, default: '' },
    },
    events: ['input', 'submit'],
    container: false,
    hasText: false,
    control: true,
  },
  checkbox: {
    props: {
      label: { type: text, required: true },
      checked: { type: bool, default: false },
      disabled: { type: bool, default: false },
    },
    events: ['change'],
    container: false,
    hasText: false,
    control: true,
  },
  switch: {
    props: {
      label: { type: text, required: true },
      on: { type: bool, default: false },
      disabled: { type: bool, default: false },
    },
    events: ['change'],
    container: false,
    hasText: false,
    control: true,
  },
  progress: {
    props: {
      kind: { type: { kind: 'enum', values: ['bar', 'ring'] }, default: 'bar' },
      value: { type: { kind: 'number', min: 0 }, default: 0 },
      max: { type: { kind: 'number', min: 0 }, default: 1 },
      size: { type: { kind: 'number', min: 24, max: 200 }, default: 56 },
    },
    events: [],
    container: false,
    hasText: false,
    control: false,
  },
  bubble: { props: {}, events: [], container: true, hasText: true, control: false },
  me: {
    props: {
      size: { type: { kind: 'enum', values: ['s', 'm', 'l'] }, default: 'm' },
      mood: { type: text },
    },
    events: [],
    container: false,
    hasText: false,
    control: false,
  },
  /** A page of a room: the root of a page instance (docs/ui/design_navigation.md §4.4). Only at the top level. */
  page: {
    props: { title: { type: text }, gap: { type: spaceToken, default: 'm' }, padding: { type: spaceToken, default: 'm' } },
    events: [],
    container: true,
    hasText: false,
    control: false,
  },
  stack: {
    props: { gap: { type: spaceToken, default: 's' }, padding: { type: spaceToken }, align: { type: align, default: 'stretch' } },
    events: [],
    container: true,
    hasText: false,
    control: false,
  },
  row: {
    props: { gap: { type: spaceToken, default: 's' }, align: { type: align, default: 'center' } },
    events: [],
    container: true,
    hasText: false,
    control: false,
  },
  list: {
    props: { gap: { type: spaceToken, default: 's' } },
    events: [],
    container: true,
    hasText: false,
    control: false,
  },
  scroll: {
    props: { gap: { type: spaceToken, default: 's' } },
    events: [],
    container: true,
    hasText: false,
    control: false,
  },
  canvas: {
    props: { rows: { type: { kind: 'number', min: 1, max: 2000 } } },
    events: [],
    container: true,
    hasText: false,
    control: false,
  },
};

/** Block-room authoring vocabulary, with grid units and literal-art bindings. */
const measure: PropSpec = { type: { kind: 'number', min: 0 } };
const plain: PropSpec = { type: text };
const choice = (...values: string[]): PropSpec => ({ type: { kind: 'enum', values } });
const artProps: Record<string, PropSpec> = {
  art: plain, skin: plain, follow: plain, 'art-value': { type: { kind: 'number' } }, depth: choice('far', 'mid', 'near'),
  // Its light (design_block_world §5.9.5); values out of range are clamped and the checker warns.
  light: choice('point', 'spot', 'area'),
  ...Object.fromEntries(LIGHT_FIELDS.map(f => [`light-${f}`, { type: { kind: 'number' } } as PropSpec])),
};
function blockSpec(base: ComponentSpec, props: Record<string, PropSpec>): ComponentSpec {
  return { ...base, props: { ...props, ...artProps } };
}
const flowProps = { gap: measure, padding: measure, align: { type: align } };
const blockLeaf: ComponentSpec = { container: false, hasText: false, control: false, props: {}, events: [] };
export const BLOCK_VOCABULARY: Record<string, ComponentSpec> = {
  page: blockSpec(VOCABULARY.page, { ...flowProps, title: plain, clear: plain }),
  stack: blockSpec(VOCABULARY.stack, flowProps),
  row: blockSpec(VOCABULARY.row, flowProps),
  list: blockSpec(VOCABULARY.list, flowProps),
  scroll: blockSpec(VOCABULARY.scroll, flowProps),
  canvas: blockSpec(VOCABULARY.canvas, flowProps),
  'text-frame': blockSpec(VOCABULARY.text, {
    font: choice('short', 'long'), size: choice('display','title','body','caption'),
    colour: plain, outline: plain, glow: plain, lit: { type: { kind: 'number', min: 0, max: 1 } },
    weight: choice('normal','bold'), align: choice('start','center','end'),
    'max-lines': { type: { kind: 'number', min: 1 } },
  }),
  button: blockSpec(VOCABULARY.button, { disabled: { type: bool } }),
  checkbox: blockSpec(VOCABULARY.checkbox, VOCABULARY.checkbox.props),
  switch: blockSpec(VOCABULARY.switch, VOCABULARY.switch.props),
  input: blockSpec(VOCABULARY.input, VOCABULARY.input.props),
  portal: blockSpec({ ...VOCABULARY.button, container: true }, { room: plain, page: plain, label: plain }),
  'tap-area': blockSpec({ ...blockLeaf, events: ['tap'], container: true }, {}),
  image: blockSpec(blockLeaf, { src: plain, label: plain }),
  me: blockSpec(blockLeaf, { mood: plain }),
  /** A music wall, drawn from its score (design_music §4.4). */
  music: blockSpec(blockLeaf, { score: plain, skin: plain }),
  effect: blockSpec(blockLeaf, { type: plain, play: plain, blocks: plain, direction: { type: { kind: 'number' } }, count: measure }),
};

export const CANVAS_COLUMNS = 48;

/** A card with a click handler is tappable too. */
export function isControl(type: string, events: readonly string[] | undefined): boolean {
  const spec = VOCABULARY[type];
  if (!spec) return false;
  return spec.control || (type === 'card' && !!events?.includes('click'));
}

export type CheckResult = { ok: true } | { ok: false; reason: string };

function isSegment(v: unknown): boolean {
  if (typeof v === 'string') return true;
  if (!v || typeof v !== 'object') return false;
  const k = (v as { kind?: unknown }).kind;
  return k === 'number' || k === 'date' || k === 't' || k === 'list';
}

/** Checks one value against a prop kind. Values from the logic layer are untrusted. */
export function checkValue(type: PropKind, value: unknown): CheckResult {
  switch (type.kind) {
    case 'token':
    case 'enum':
      return typeof value === 'string' && type.values.includes(value)
        ? { ok: true }
        : { ok: false, reason: `expected one of ${type.values.join(', ')}` };
    case 'text':
      if (typeof value === 'string') return { ok: true };
      return Array.isArray(value) && value.every(isSegment) ? { ok: true } : { ok: false, reason: 'expected text' };
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, reason: 'expected a finite number' };
      if (type.min !== undefined && value < type.min) return { ok: false, reason: `expected at least ${type.min}` };
      if (type.max !== undefined && value > type.max) return { ok: false, reason: `expected at most ${type.max}` };
      return { ok: true };
    case 'boolean':
      return typeof value === 'boolean' ? { ok: true } : { ok: false, reason: 'expected true or false' };
  }
}
