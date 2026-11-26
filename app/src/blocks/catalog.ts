/**
 * Block catalog v0 (docs/ui/design_block_world.md §4.2; the MVP list is
 * plan_block_world §10). Type ids and colour names follow the Warm Cabin
 * reference set. Colour values live only in style packs.
 */
import { activeProps, fullProps, type ActiveProps } from './registry.ts';
import type { BlockRef, BlockType, PropValue } from './types.ts';

const C = (s: string) => s.split(' ');

const NATURAL = ['natural'];
const BUILT = ['built'];
const SOFT = ['soft'];
const PAPER = ['paper-craft'];
const SPECIAL = ['special'];

export const BLOCK_TYPES: readonly BlockType[] = [
  // natural
  { id: 'soil', grain: 'block', tags: NATURAL, colours: C('loam cider clay silt peat moss terracotta humus'),
    props: { thickness: 3 }, placement: { connects: ['grass', 'stone', 'sand', 'snow'] } },
  { id: 'grass', grain: 'block', tags: NATURAL, colours: C('meadow spring olive moss emerald straw mint jade'),
    props: { thickness: 2, growth: true, flammability: 1 }, placement: { connects: ['soil'] }, behaviours: ['grow'] },
  { id: 'stone', grain: 'block', tags: NATURAL, colours: C('river slate chalk shale granite onyx jade rose'),
    props: { thickness: 3 }, placement: { connects: ['soil'] } },
  { id: 'ice', grain: 'block', tags: NATURAL, colours: C('glacier frost lagoon periwinkle seafoam dusk pearl opal'),
    props: { thickness: 3, opacity: 'glass', surface: 'glossy' } },
  { id: 'log', grain: 'block', tags: NATURAL, colours: C('maple cedar pine walnut birch cherry spruce teak'),
    props: { thickness: 3, flammability: 2 }, placement: { connects: ['leaves'] }, behaviours: ['burn'] },
  { id: 'planks', grain: 'block', tags: NATURAL, colours: C('oak pine maple cedar walnut birch ash cherry'),
    props: { thickness: 3, flammability: 2 }, behaviours: ['burn'] },
  { id: 'leaves', grain: 'block', tags: NATURAL, colours: C('fern lime ivy jade sage pine mint autumn'),
    props: { thickness: 2, flammability: 1, growth: true }, placement: { connects: ['log'] }, behaviours: ['grow', 'burn'] },
  { id: 'sand', grain: 'block', tags: NATURAL, colours: C('dune shell apricot ivory ochre clay rose gold'),
    props: { thickness: 2, gravity: true }, placement: { connects: ['soil', 'water'] }, behaviours: ['fall'] },
  { id: 'snow', grain: 'block', tags: NATURAL, colours: C('drift pearl blue dawn mint oat alpine twilight'),
    props: { thickness: 2, gravity: true }, placement: { connects: ['soil', 'stone'] }, behaviours: ['fall'] },
  { id: 'flower', grain: 'block', tags: NATURAL, colours: C('coral poppy blush rose peach butter violet cream'),
    props: { thickness: 1, growth: true, flammability: 1 }, behaviours: ['grow'] },
  { id: 'vine', grain: 'block', tags: NATURAL, colours: C('ivy jade fern lime sage pine mint rust'),
    props: { thickness: 1, growth: true, flammability: 1 }, behaviours: ['grow'] },
  // built
  { id: 'brick', grain: 'block', tags: BUILT, colours: C('salmon adobe clay apricot rose umber biscuit berry'),
    props: { thickness: 3 } },
  { id: 'metal', grain: 'block', tags: BUILT, colours: C('brass copper gold bronze pewter silver rose teal'),
    props: { thickness: 2, surface: 'metal' } },
  { id: 'glass', grain: 'block', tags: BUILT, colours: C('aqua sky mint honey tea lilac rose clear'),
    props: { thickness: 1, opacity: 'glass', surface: 'glossy' } },
  { id: 'tile', grain: 'block', tags: BUILT, colours: C('marigold porcelain coral sage jade pool mauve terracotta'),
    props: { thickness: 1, surface: 'glossy' } },
  { id: 'plaster', grain: 'block', tags: BUILT, colours: C('biscuit custard almond blush shell mint honey clay'),
    props: { thickness: 2 } },
  // soft
  { id: 'cloth', grain: 'block', tags: SOFT, colours: C('gingham marigold denim reed cloud rose lavender indigo'),
    props: { thickness: 1, flammability: 2 }, behaviours: ['burn'] },
  { id: 'wool', grain: 'block', tags: SOFT, colours: C('berry honey mint robin tomato lilac cream pine'),
    props: { thickness: 2, flammability: 2 }, behaviours: ['burn'] },
  { id: 'leather', grain: 'block', tags: SOFT, colours: C('cognac saddle honey rose cocoa wine moss tan'),
    props: { thickness: 1, flammability: 1 } },
  // paper craft
  { id: 'kraft', grain: 'block', tags: PAPER, colours: C('honey oat toast ginger clay rose reed wheat'),
    props: { thickness: 1, flammability: 3 }, behaviours: ['burn'] },
  { id: 'dotted', grain: 'block', tags: PAPER, colours: C('vanilla blush mint blue lilac lemon biscuit peach'),
    props: { thickness: 1, flammability: 3 }, behaviours: ['burn'] },
  { id: 'grid', grain: 'block', tags: PAPER, colours: C('mint cream blush azure oat lilac butter jade'),
    props: { thickness: 1, flammability: 3 }, behaviours: ['burn'] },
  { id: 'washi', grain: 'block', tags: PAPER, colours: C('coral mint lemon rose sky plum peach jade'),
    props: { thickness: 0, opacity: 'mist', flammability: 3 }, placement: { overlay: true }, behaviours: ['burn'] },
  { id: 'torn', grain: 'block', tags: PAPER, colours: C('ivory tea petal fern sand lilac blue apricot'),
    props: { thickness: 1, flammability: 3 }, placement: { edge: 'torn' }, behaviours: ['burn'] },
  { id: 'rim', grain: 'block', tags: PAPER, colours: C('cream peach mint pearl honey sky rose lilac'),
    props: { thickness: 1, flammability: 3 } },
  { id: 'felt', grain: 'block', tags: PAPER, colours: C('jade berry peach lemon steel lilac coral pine'),
    props: { thickness: 2, flammability: 2 }, behaviours: ['burn'] },
  { id: 'cardboard', grain: 'block', tags: PAPER, colours: C('caramel oat biscuit toasted peach rye malt honey'),
    props: { thickness: 2, flammability: 3 }, behaviours: ['burn'] },
  // special
  { id: 'water', grain: 'block', tags: SPECIAL, colours: C('brook pool lagoon mint sky cobalt dusk tide'),
    props: { thickness: 1, opacity: 'glass', surface: 'glossy', reflect: true }, placement: { connects: ['sand', 'stream'] } },
  { id: 'stream', grain: 'block', tags: SPECIAL, colours: C('brook pool lagoon mint sky cobalt dusk tide'),
    props: { thickness: 1, opacity: 'glass', surface: 'glossy' }, placement: { connects: ['water'] } },
  { id: 'fire', grain: 'block', tags: SPECIAL, colours: C('ember hearth amber sunrise ochre coral candle gold'),
    props: { thickness: 1, light: 4 } },
  { id: 'glow', grain: 'block', tags: SPECIAL, colours: C('honey butter peach ember candle rose pear amber'),
    props: { thickness: 1, light: 6 } },
  { id: 'cloud', grain: 'block', tags: SPECIAL, colours: C('cream pearl mauve sky pink butter mist dawn'),
    props: { thickness: 2 } },
  { id: 'mist', grain: 'block', tags: SPECIAL, colours: C('seafoam ivory sky lilac rose mint tea blue'),
    props: { thickness: 0, opacity: 'mist' } },
  // solid colour
  { id: 'paint', grain: 'half', tags: ['solid'], props: { thickness: 1 },
    colours: C('poppy rose blush apple berry plum orchid lilac grape inkblue cornflower sky robin baltic teal ' +
      'jade seafoam mint pine fern grass pear celery butter yolk honey saffron pumpkin apricot peach papaya ' +
      'coral terracotta brick cream biscuit sand maple toast cocoa ink') },
];

/** Renamed or removed names keep resolving here. */
export const TYPE_ALIASES: Readonly<Record<string, string>> = { wood: 'planks', tape: 'washi', light: 'glow' };
export const COLOUR_ALIASES: Readonly<Record<string, string>> = { 'paint:white': 'paint:cream' };

const BY_ID = new Map(BLOCK_TYPES.map(t => [t.id, t]));

export function blockType(id: string): BlockType | undefined {
  return BY_ID.get(TYPE_ALIASES[id] ?? id);
}

export interface ResolvedRef {
  type: BlockType;
  colour: string;
  /** Canonical `type:colour`, without the shade stop. */
  ref: BlockRef;
  /** A shade stop 0–4 she chose (§4.2): this shade, whatever the pattern. */
  stop?: number;
}

/** Resolves a BlockRef through aliases to its type, colour and shade stop; undefined if unknown. */
export function resolveRef(ref: BlockRef): ResolvedRef | undefined {
  let stop: number | undefined;
  const parts = ref.split(':');
  if (parts.length === 3) {
    if (!/^[0-4]$/.test(parts[2])) return undefined;
    stop = Number(parts[2]);
    ref = parts[0] + ':' + parts[1];
  } else if (parts.length > 3) return undefined;
  const aliased = COLOUR_ALIASES[ref] ?? ref;
  const i = aliased.indexOf(':');
  const type = blockType(i < 0 ? aliased : aliased.slice(0, i));
  if (!type) return undefined;
  let colour = i < 0 ? type.colours[0] : aliased.slice(i + 1);
  const viaType = COLOUR_ALIASES[`${type.id}:${colour}`];
  if (viaType) colour = viaType.slice(viaType.indexOf(':') + 1);
  if (!type.colours.includes(colour)) return undefined;
  return stop === undefined ? { type, colour, ref: `${type.id}:${colour}` } : { type, colour, ref: `${type.id}:${colour}`, stop };
}

/** The read-only lookup she uses: `blocks.props(ref)` (§4.2.1). */
export function props(ref: BlockRef): Record<string, PropValue> | undefined {
  const r = resolveRef(ref);
  return r ? fullProps(r.type.props) : undefined;
}

export function active(ref: BlockRef): ActiveProps | undefined {
  const r = resolveRef(ref);
  return r ? activeProps(r.type.props) : undefined;
}
