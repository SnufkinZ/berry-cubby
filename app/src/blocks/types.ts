/**
 * Block world data shapes (docs/ui/design_block_world.md §4.2–§4.4).
 * Types only. Pack rule contents (pattern, edge, join, shadow, glass, light)
 * are the v0 answer to plan_block_world §12.
 */

/** `type:colour`, a bare `type` for its default colour, or `type:colour:stop` for one of its 5 shades (0–4). */
export type BlockRef = string;
/** `#RRGGBB`, upper case. Only packs hold colour values. */
export type RGB = string;
export type DepthPlane = 'far' | 'mid' | 'near';
export interface WindowLightOptions {
  strength: number;
  length: number;
  softness: number;
  scatter: number;
  pool: number;
  spill: number;
}
export interface ViewerHaloOptions {
  strength: number;
  radius: number;
  window: number;
  lamp: number;
  pool: number;
}
export interface PageWindowOptions {
  enabled: boolean;
  strength: number;
  leaves: boolean;
  leafShade: number;
}
export interface ExteriorKeyframe {
  hour: number;
  sky: RGB;
  sun?: RGB;
  strength: number;
}
export interface ShaderPack {
  id: string;
  name: string;
  version: number;
  sampling: 'continuous' | 'block';
  normals: 'smooth' | 'block';
  softAir: boolean;
  levels?: number;
  reach: number;
  /** The most a placed light may set (design_block_world §5.9.5). */
  lightLimits: { reach: number; strength: number };
  ambient: number;
  occlusion: number;
  shadow: { strength: number; softness: number };
  specular: Record<'glossy' | 'metal', { strength: number; tightness: number }>;
  water: { mix: number; fade: number; ripple: number };
  windowLight: WindowLightOptions;
  exterior: ExteriorKeyframe[];
  viewerHalo: ViewerHaloOptions;
  pageWindow: PageWindowOptions;
  bloom: number;
  haze: Record<DepthPlane, number>;
  skyFloor: RGB;
  sky: { hour: number; sun: [number, number, number]; sunlight: RGB; sky: RGB; daylight: number }[];
  grade: { shoulder: number };
}
export type PropValue = boolean | number | string;

// ---------------------------------------------------------------- block types

export interface BlockType {
  id: string;
  /** 'half' only for the paint family, used by official icons. */
  grain: 'block' | 'half';
  /** Curated colour names; the first is the default. */
  colours: string[];
  tags?: string[];
  /** Values that differ from the registry default (§4.2.1). */
  props: Record<string, PropValue>;
  placement?: {
    /** Joins with these types inside the same sheet: no outline between them, a seam instead. */
    connects?: string[];
    /** Lies on the block below without hiding its shape: no edges, no rounding. */
    overlay?: true;
    /** Grows a one-block rim around its cluster, inside the sheet. */
    rim?: { type: BlockRef };
    edge?: 'torn' | 'straight';
  };
  /** Official behaviour ids; not executed in this version. */
  behaviours?: string[];
}

export interface PropertyDef {
  id: string;
  kind: 'bool' | 'number' | 'enum';
  values?: string[];
  min?: number;
  max?: number;
  unit?: string;
  default: PropValue;
  status: 'active' | 'reserved';
  since: number;
}

// ---------------------------------------------------------------- style packs

/** A material colour. `ramp` runs darkest to lightest; `ramp[2]` is the base. */
export interface PackColour {
  base: RGB;
  ramp: RGB[];
  /** Glass and mist: overrides the material's cover. */
  cover?: number;
}

/**
 * A regional pattern picks a ramp offset (-2..2) from the block's position in
 * its sheet and a fixed seed. `cycle` shifts the pattern by one block per step:
 * vertical fibre falls, every other pattern moves sideways.
 */
export type PatternRule = (
  | { kind: 'flat' }
  /** Board rows `h` high, end joints every `len`, staggered by half. */
  | { kind: 'planks'; h: number; len: number }
  /** Brick bond: courses `h` high, bricks `w` wide, mortar at offset `line`. */
  | { kind: 'bond'; w: number; h: number; line: number }
  /** Single scattered blocks at `offset`; density 0–1. */
  | { kind: 'speckle'; density: number; offset: number }
  /** Each block -1, 0 or +1; `amount` 0–1 is the share that is not 0. */
  | { kind: 'noise'; amount: number }
  | { kind: 'dots'; step: number; offset: number }
  | { kind: 'grid'; step: number; offset: number }
  | { kind: 'stripe'; w: number; dir: 'h' | 'v' | 'd'; offset: number }
  /** Grain runs along `dir` in segments `len` long. */
  | { kind: 'fibre'; dir: 'h' | 'v'; len: number; density: number }
  /** Patches `size` blocks square, each -1, 0 or +1. */
  | { kind: 'cluster'; size: number }
  /**
   * Rows `h` high with a one-block seam at `seam` under each; boards of seeded
   * lengths within `len`, ends staggered; on a `grain.share` of boards one
   * lighter run whose length is within `grain.len`; `tones`: a whole board is one
   * shade lighter or darker on that share of boards, each.
   */
  | { kind: 'boards'; h: number; len: [number, number]; seam: number; grain?: { len: [number, number]; share: number }; tones?: number }
  /** Connected patches whose size is within `size`, each one shade lighter, darker or the base. */
  | { kind: 'facets'; size: [number, number] }
  /** Sparse horizontal runs whose length is within `len`, at `offset`; `density` 0–1 per run slot. */
  | { kind: 'pockets'; len: [number, number]; density: number; offset: number }
  /** A band `w` blocks wide along the cluster's outline, at `offset` (drawn in stage A). */
  | { kind: 'hem'; w: number; offset: number }
) & { cycle?: { fps: number } };

/**
 * How a cluster's outline is drawn. `lip`: the outline facing the light
 * (top and start) is one shade lighter, one block deep; the far side gets no
 * dark outline. `round`: drop a corner block where two straight edges of 4+
 * blocks meet.
 */
export interface EdgeRule {
  lip: boolean;
  round?: boolean;
}

/** The line where a connected type meets this one, drawn on this side. */
export interface JoinRule {
  seam: 'none' | 'soft' | 'strong';
}

/** Waterline, shore foam, depth bands and glints of a liquid cluster (ramp offsets). */
export interface LiquidRule {
  waterline: number;
  foam: number;
  depth: { every: number; max: number };
  glint?: { density: number; fps: number };
}

/** Diagonal glare streaks across glass from its lit corner, `offset` shades lighter. */
export interface GlareRule {
  width: 1 | 2;
  streaks: 1 | 2;
  offset: number;
}

export interface MaterialStyle {
  colours: Record<string, PackColour>;
  pattern?: PatternRule;
  edges?: EdgeRule;
  joins?: Record<string, JoinRule>;
  /** Glass and mist: how much of its colour covers what lies beneath, 0–1. */
  cover?: number;
  liquid?: LiquidRule;
  glare?: GlareRule;
}

/** Default cover for glass and mist without their own. */
export interface GlassTable {
  glass: number;
  mist: number;
}

export type Surface = 'matte' | 'glossy' | 'metal';

/** How a surface answers light at full strength. */
export interface SurfaceResponse {
  /** How far lit cells move toward the light's colour. */
  tint: number;
  /** Ramp steps lighter. */
  lift: number;
  /** Extra contact shades where it receives contact. */
  shade: number;
}

/** Emitted light reaches its radius in `levels` quantized strengths. */
export interface LightTable {
  levels: number;
  /** Shades lighter an emitting block is drawn in the fallback layer. */
  emit: number;
  surfaces: Record<Surface, SurfaceResponse>;
}

/** Reflecting surfaces: the mirrored colour moves toward the surface's own by mix + fade × depth. */
export interface ReflectTable {
  mix: number;
  fade: number;
  ripple: { fps: number };
}

export type FontRef = string;

export const CHROME_ICONS = ['today', 'her', 'chat', 'back', 'avatar'] as const;
export type ChromeIcon = typeof CHROME_ICONS[number];

export interface PackChrome {
  navBar: 'pixel' | 'smooth';
  ink?: string;
  inkMuted?: string;
  inkActive?: string;
  outline?: string;
  bar?: Art;
  tab?: Art;
  ring?: Art;
}

export type ControlKind = 'button' | 'checkbox' | 'switch' | 'input' | 'portal';
export interface StylePack {
  skins: Record<ControlKind, Art>;
  page: { backdrop: BlockRef; text: string };
  id: string;
  /** A translation key. */
  name: string;
  version: number;
  materials: Record<string, MaterialStyle>;
  /** Shades a supported block darkens (§5.1). */
  contact: number;
  glass: GlassTable;
  light: LightTable;
  reflect: ReflectTable;
  text: Record<string, RGB>;
  /** Recommended text colours. Keys: a full BlockRef, or a type id as the default for its colours. */
  textOn: Record<string, string[]>;
  /** The backing plate behind revealed text when outline and glow fall short. */
  reveal: { plate: RGB };
  fonts: { short: FontRef; long: FontRef; byScript?: Record<string, { short: FontRef; long: FontRef }> };
  chrome?: PackChrome;
  icons?: Partial<Record<ChromeIcon, Art>>;
  /** The effect type each tree change plays (§5.10). */
  transitions: { add: string; remove: string; move: string; redraw: string };
}

// ---------------------------------------------------------------- effects

/** An official effect: particles of whole blocks that move smoothly (§5.10). */
export interface EffectType {
  id: string;
  /** Default particle colours. */
  blocks: BlockRef[];
  /** Particles per play. */
  count: number;
  /** Lifetime in ms; each particle lives between 60% and 100% of it. */
  life: number;
  motion: {
    /** Initial speed in blocks per second. */
    speed: number;
    /** Spread around the direction, in degrees. */
    spread: number;
    /** Blocks per second squared, downward. */
    gravity: number;
    /** Speed lost per second, as a rate (0 keeps speed). */
    drag: number;
  };
  /** The default direction in degrees: 0 points to the end, -90 up. */
  direction: number;
  /** Particles shrink to nothing over the last third of their life. */
  shrink?: true;
  /** What a caller may set. */
  params: ('blocks' | 'count' | 'direction')[];
}

// ---------------------------------------------------------------- sheets and art

export interface Sheet {
  w: number;
  h: number;
  /** One character per reference; '.' is empty. */
  legend: Record<string, BlockRef>;
  rows: string[];
  stretch?:
    | { kind: 'fixed' }
    | { kind: 'nine'; left: number; right: number; top: number; bottom: number }
    | { kind: 'repeat'; x?: [number, number]; y?: [number, number] };
}

export type State = 'pressed' | 'disabled' | 'focus' | 'checked' | 'selected';

export interface Art {
  grain: 'block' | 'half';
  base: Sheet[];
  steps?: { at: number[]; sheets: Sheet[][] };
  states?: Partial<Record<State, { sheets?: Sheet[]; replace?: true; offset?: { x: number; y: number } }>>;
  frames?: { sheets: Sheet[][]; fps: 4 | 6 | 8 | 12 };
  /** Where it rests, in blocks; default: the lowest block of each column. An empty list touches nothing. */
  support?: { x: number; y: number; w: number }[];
}
