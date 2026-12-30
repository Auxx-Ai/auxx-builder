/**
 * The layer functions of wall, floor, roof, toposolid and ceiling stacks, and the wall core
 * functions; split from `element-types.ts`, which re-exports them.
 */
export const LAYER_FUNCTIONS = [
  'finish',
  'sheathing',
  'framing',
  'slab',
  'masonry',
  'insulation',
  'cladding',
  // Schema 128: earth, gravel, sand; toposolid stacks only.
  'soil',
  // `AIR_LAYER_SCHEMA`: a ventilated or unventilated gap with thickness and nothing to buy; walls,
  // floors, roofs and ceilings, never a wall core.
  'air',
] as const
export type LayerFunction = (typeof LAYER_FUNCTIONS)[number]
export const WALL_LAYER_FUNCTIONS = [
  'finish',
  'sheathing',
  'framing',
  'masonry',
  'insulation',
  'cladding',
  'air',
] as const satisfies readonly LayerFunction[]
export const FLOOR_LAYER_FUNCTIONS = [
  'finish',
  'sheathing',
  'framing',
  'slab',
  'air',
] as const satisfies readonly LayerFunction[]
/** Roof layers, top → bottom: roofing (`cladding`), sheathing, rafters, insulation, a ceiling finish. */
export const ROOF_LAYER_FUNCTIONS = [
  'cladding',
  'sheathing',
  'framing',
  'insulation',
  'finish',
  'air',
] as const satisfies readonly LayerFunction[]
/**
 * Toposolid layers, top → bottom (schema 128, TS7, TS21): soil layers (Topsoil, Earth, Gravel), and
 * a paving finish or slab where a site type wants one. `soil` is allowed in no other stack.
 */
export const TOPOSOLID_LAYER_FUNCTIONS = [
  'soil',
  'finish',
  'slab',
] as const satisfies readonly LayerFunction[]
/**
 * Ceiling layers, top → bottom (`CEILINGS_SCHEMA`, CE2): insulation, framing (furring, grid
 * runners), sheathing and the finish (board, tile) at the underside.
 */
export const CEILING_LAYER_FUNCTIONS = [
  'insulation',
  'framing',
  'sheathing',
  'finish',
  'air',
] as const satisfies readonly LayerFunction[]
/** Wall core functions: a wall stack holds at most one of them. */
export const WALL_CORE_FUNCTIONS = [
  'framing',
  'masonry',
] as const satisfies readonly LayerFunction[]
