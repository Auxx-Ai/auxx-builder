/**
 * Drafting values of layer 1 of the style chain: the one pen table with the role each draw site
 * uses, and the one table of paper text heights. Every value is today's (`drafting.test.ts` pins
 * them to literals); lookups and paper/pixel conversions are in `src/units/paper.ts`. A new pen,
 * role or text height is one entry here.
 */

/** Pen widths in paper mm, thinnest first, with their inspector names. */
export const PEN_TABLE = Object.freeze([
  Object.freeze({ id: 'extra-fine', mm: 0.13, name: 'Extra fine' }),
  Object.freeze({ id: 'fine', mm: 0.18, name: 'Fine' }),
  Object.freeze({ id: 'thin', mm: 0.25, name: 'Thin' }),
  Object.freeze({ id: 'medium', mm: 0.35, name: 'Medium' }),
  Object.freeze({ id: 'wide', mm: 0.5, name: 'Wide' }),
  Object.freeze({ id: 'bold', mm: 0.7, name: 'Bold' }),
  Object.freeze({ id: 'heavy', mm: 1, name: 'Heavy' }),
  Object.freeze({ id: 'extra-wide', mm: 1.4, name: 'Extra wide' }),
] as const)

export type Pen = (typeof PEN_TABLE)[number]
export type PenId = Pen['id']

/** Paper-mm width of each table pen by id. */
export const PEN_MM: Readonly<Record<PenId, number>> = Object.freeze(
  Object.fromEntries(PEN_TABLE.map((pen) => [pen.id, pen.mm])) as Record<PenId, number>,
)

/**
 * Every pen a draw site uses, by role. The values are today's widths written as pens of the table;
 * the role names are code names only (the symbol catalog's "medium" 0.25 mm is `symbolMedium`, the
 * table's Thin).
 */
export const PEN_ROLES = Object.freeze({
  /** The default pen of a drafting line: dimensions, text frames, sketch lines (`defaultPenMm`). */
  default: 'thin',
  /** Detail lines and filled-region edges without a style (`SKETCH_STYLE_DEFAULTS.line`). */
  sketchLine: 'thin',
  /** Plan sketch drawing (`SKETCH_DRAWING`): walls, items, details, secondary lines, components, centrelines. */
  wallCut: 'wide',
  itemProjection: 'medium',
  detail: 'thin',
  secondary: 'thin',
  component: 'fine',
  centerline: 'fine',
  /** Built-in graphics (`BUILTIN_GRAPHICS`): building and opening projection, member cut. */
  modelProjection: 'thin',
  modelCut: 'wide',
  openingLine: 'thin',
  /** Gridlines, levels and coordinate points (`PENS[2]` today). */
  datum: 'thin',
  /** The leader of text notes and elevation annotations (`ANNOTATION_LEADER.penMm`). */
  leader: 'fine',
  /** Schedules on sheets: the grid's outline and header rule, and the rules between cells. */
  scheduleFrame: 'medium',
  scheduleRule: 'fine',
  /** The border of a title block; its inner rules use `default`. */
  titleBlockBorder: 'wide',
  /** Hatch lines of printed patterns (`pens[0]`). */
  printHatch: 'extra-fine',
  /** The built-in symbols (`SYMBOL_STYLE.pens`: fine, "medium", "wide"). */
  symbolFine: 'fine',
  symbolMedium: 'thin',
  symbolWide: 'medium',
  /** The starter subcategories of 2D families: Outline, Hidden, Hatch. */
  subcategoryOutline: 'medium',
  subcategoryHidden: 'fine',
  subcategoryHatch: 'extra-fine',
  /** The cut line of the starter section type (`pens[2]`). */
  sectionLine: 'thin',
} as const satisfies Record<string, PenId>)

export type PenRole = keyof typeof PEN_ROLES

/** The text height presets, smallest first. */
export type TextHeightPreset = 'small' | 'standard' | 'large' | 'heading' | 'title'

/**
 * Text height presets in paper mm by unit family; imperial ones are exact inch fractions
 * (1/16″, 3/32″, 1/8″, 3/16″, 1/4″), so standard text at 1/4″ = 1′-0″ is 114.3 mm in the model.
 */
export const TEXT_HEIGHT_PRESETS_MM = Object.freeze({
  imperial: Object.freeze({
    small: 1.5875,
    standard: 2.38125,
    large: 3.175,
    heading: 4.7625,
    title: 6.35,
  }),
  metric: Object.freeze({ small: 1.8, standard: 2.5, large: 3.5, heading: 5, title: 7 }),
} as const satisfies Record<'imperial' | 'metric', Record<TextHeightPreset, number>>)

/**
 * Fixed paper text heights that are not unit presets (named exceptions until `EH-SYM`): the
 * built-in symbols and the title blocks (the imperial presets rounded).
 */
export const FIXED_TEXT_HEIGHTS_MM = Object.freeze({
  symbolSmall: 2,
  symbolLabel: 2.5,
  symbolHeading: 3.5,
  symbolTitle: 4,
  titleBlockLabel: 1.6,
  titleBlockBody: 2.4,
  titleBlockLarge: 3.2,
  titleBlockNumber: 6.4,
} as const)

export type FixedTextHeight = keyof typeof FIXED_TEXT_HEIGHTS_MM
