/**
 * The schedule kind registry: every table kind the index reads as data, in place of a chain of
 * title tests. Per kind: the title words naming it, the header words suggesting it, its **role**,
 * the element kind its rows are, how a size's sides read, and what its row values mean as measures
 * of one element (the Estimator's `elements` port, `src/pdf/agent/element-source.ts`). A new kind
 * is a row here and its fixtures. Pure data and tests; `./schedule.ts` reads tables with it.
 *
 * Roles (the plan's table):
 *
 * - **element:** rows are elements matched to tags: counts and checks (door, column, pile).
 * - **type:** rows define a type (slab, wall): elements with their properties, no counts checked
 *   (a type is not tagged once per element).
 * - **reference:** no elements (finish, hardware; later lap splices, mixes, loads).
 * - **meta:** checks the index itself: the drawing list against the sheets found.
 *
 * Each kind also has a **takeoff recipe**: what taking it off makes, in `takeoff` with its Used for
 * words. Whether a recipe is offered yet is apart from the recipe, in `RECIPE_OFFERED`.
 *
 * Element kinds follow `DI-1`'s fixed list (`ELEMENT_KINDS` of `src/persistence/set-findings.ts`)
 * plus `other` with a name (plan Q9): slab, grade beam, pile and rebar are `other`, so the saved
 * format is unchanged.
 */
import { readColumnSchedule } from './column-schedule'

/** Table kinds: the first build's eleven and `DI-10`'s. */
export const SCHEDULE_KINDS = [
  'door',
  'window',
  'column',
  'beam',
  'footing',
  'finish',
  'room',
  'hardware',
  'fixture',
  'equipment',
  'slab',
  'wall',
  'grade-beam',
  'pile',
  'drawing-list',
  'bar-bending',
  'generic',
] as const
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number]

export type ScheduleRole = 'element' | 'type' | 'reference' | 'meta'

/** The element kinds of the index (`ELEMENT_KINDS`, `src/persistence/set-findings.ts`). */
export type ScheduleElementKind =
  | 'door'
  | 'window'
  | 'column'
  | 'beam'
  | 'footing'
  | 'wall-type'
  | 'room'
  | 'fixture'
  | 'equipment'
  | 'other'

/**
 * A row value read as a side, mm: `vertical` is the thickness, else the height; `depthOrWidth`
 * the depth, else the width (a square column).
 */
export type SideRead =
  | 'width'
  | 'depth'
  | 'height'
  | 'thickness'
  | 'length'
  | 'diameter'
  | 'vertical'
  | 'depthOrWidth'

/** What a kind's row values mean as measures of one element (`elementMeasures`). */
export interface KindMeasures {
  /** Lengths by measure name, in the order listed. */
  sides: readonly (readonly [name: string, read: SideRead])[]
  /** The plan section's two sides: `Area` and `Perimeter`. */
  plan?: readonly [SideRead, SideRead]
  /** A round section's diameter: `Area` and `Perimeter` of the circle. */
  round?: SideRead
  /** The side `Volume` multiplies the section by. */
  vertical?: SideRead
  /** Bars (`bar-bending`): the bar's diameter, length, total length and weight. */
  bars?: true
}

/**
 * What taking a kind off makes (the plan's recipe table):
 *
 * - **linear:** one condition per mark, a Linear per placed run.
 * - **count:** one condition per mark or size, a count at each tag.
 * - **conditions:** conditions only, drawn by hand; later.
 * - **none:** nothing.
 * - **check:** nothing; checks the index.
 */
export type TakeoffRecipe = 'linear' | 'count' | 'conditions' | 'none' | 'check'

/** A kind's recipe and what it is used for, in plain words. */
export interface KindTakeoff {
  recipe: TakeoffRecipe
  /** The Tables tab's Used for once the recipe is offered (`scheduleKindUsedFor` reads it). */
  usedFor: string
}

export interface ScheduleKindDef {
  kind: ScheduleKind
  /** As the panel names it ("Grade beam schedule", "Drawing list"). */
  name: string
  role: ScheduleRole
  /** The element kind its rows are, or null (reference and meta kinds). */
  element: { kind: ScheduleElementKind; otherKind?: string } | null
  /** Title words naming the kind (tested in `TITLE_ORDER`). */
  title?: RegExp
  /** Its key column's header, before the usual ones (MARK, TAG, NO.): a drawing list's SHEET NO. */
  key?: RegExp
  /** Header words suggesting it (tested in `HEADER_ORDER`): the headers joined by " | ". */
  headers?: (heads: string, rows: readonly (readonly string[])[]) => boolean
  /**
   * False when its rows are not tagged on the plans once per element: no untagged-row or count
   * checks. Types are never checked so.
   */
  tagged?: false
  /** A size of two or three sides: width × height (doors, windows) or width × depth (sections). */
  sides: 'tall' | 'plan'
  measures: KindMeasures
  takeoff: KindTakeoff
}

const SECTION: KindMeasures = {
  sides: [
    ['Width', 'width'],
    ['Depth', 'depth'],
    ['Height', 'height'],
    ['Thickness', 'thickness'],
  ],
  plan: ['width', 'depth'],
  vertical: 'vertical',
}

const has = (pattern: RegExp) => (heads: string) => pattern.test(heads)

const LINEAR: KindTakeoff = {
  recipe: 'linear',
  usedFor: 'Lengths along the plan, sizes from rows',
}
const COUNT: KindTakeoff = { recipe: 'count', usedFor: 'Count at tags, sizes from rows' }
const CONDITIONS: KindTakeoff = { recipe: 'conditions', usedFor: 'Types, takeoff not yet offered' }
const REFERENCE: KindTakeoff = { recipe: 'none', usedFor: 'Reference only' }

/** The kinds (see the file comment). */
export const SCHEDULE_KIND_DEFS: Readonly<Record<ScheduleKind, ScheduleKindDef>> = {
  door: {
    kind: 'door',
    name: 'Door schedule',
    role: 'element',
    element: { kind: 'door' },
    title: /\bDOORS?\b/,
    headers: has(/\bDOOR\b|\bFRAME\b|\bLEAF\b/),
    sides: 'tall',
    measures: SECTION,
    takeoff: COUNT,
  },
  window: {
    kind: 'window',
    name: 'Window schedule',
    role: 'element',
    element: { kind: 'window' },
    title: /\bWINDOWS?\b|\bGLAZING\b/,
    headers: has(/\bWINDOW\b|\bGLAZING\b|\bSILL\b/),
    sides: 'tall',
    measures: SECTION,
    takeoff: COUNT,
  },
  column: {
    kind: 'column',
    name: 'Column schedule',
    role: 'element',
    element: { kind: 'column' },
    title: /\bCOLUMNS?\b/,
    headers: (_heads, rows) => !!readColumnSchedule(rows),
    sides: 'plan',
    measures: { ...SECTION, plan: ['width', 'depthOrWidth'] },
    takeoff: COUNT,
  },
  beam: {
    kind: 'beam',
    name: 'Beam schedule',
    role: 'element',
    element: { kind: 'beam' },
    title: /\bBEAMS?\b|\bGIRDERS?\b|\bJOISTS?\b|\bLINTELS?\b/,
    headers: has(/\bBEAM\b/),
    sides: 'plan',
    measures: SECTION,
    takeoff: LINEAR,
  },
  footing: {
    kind: 'footing',
    name: 'Footing schedule',
    role: 'element',
    element: { kind: 'footing' },
    title: /\bFOOTINGS?\b|\bPILE CAPS?\b/,
    headers: has(/\bFOOTING\b|\bFTG\.?\b/),
    sides: 'plan',
    // W × L × D: the second side is the footing's length, the third its depth.
    measures: {
      sides: [
        ['Width', 'width'],
        ['Length', 'depth'],
        ['Depth', 'vertical'],
        ['Thickness', 'vertical'],
      ],
      plan: ['width', 'depth'],
      vertical: 'vertical',
    },
    takeoff: COUNT,
  },
  finish: {
    kind: 'finish',
    name: 'Finish schedule',
    role: 'reference',
    element: null,
    title: /\bFINISH(ES)?\b/,
    headers: has(/^(?=.*\bFLOOR\b)(?=.*\bBASE\b)(?=.*\bCEIL(ING)?\b)/),
    sides: 'plan',
    measures: SECTION,
    takeoff: REFERENCE,
  },
  room: {
    kind: 'room',
    name: 'Room schedule',
    role: 'element',
    element: { kind: 'room' },
    title: /\bROOMS?\b|\bSPACES?\b/,
    headers: has(/\bROOM (NAME|NO\.?|NUMBER)\b|\bROOM\b/),
    sides: 'plan',
    measures: SECTION,
    takeoff: REFERENCE,
  },
  hardware: {
    kind: 'hardware',
    name: 'Hardware schedule',
    role: 'reference',
    element: null,
    title: /\bHARDWARE\b/,
    headers: (heads) => /\bHARDWARE\b/.test(heads) && !/\bFRAME\b/.test(heads),
    sides: 'plan',
    measures: SECTION,
    takeoff: REFERENCE,
  },
  fixture: {
    kind: 'fixture',
    name: 'Fixture schedule',
    role: 'element',
    element: { kind: 'fixture' },
    title: /\bFIXTURES?\b/,
    headers: has(/\bFIXTURE\b/),
    sides: 'plan',
    measures: SECTION,
    takeoff: COUNT,
  },
  equipment: {
    kind: 'equipment',
    name: 'Equipment schedule',
    role: 'element',
    element: { kind: 'equipment' },
    title: /\bEQUIPMENT\b/,
    headers: has(/\bEQUIPMENT\b/),
    sides: 'plan',
    measures: SECTION,
    takeoff: COUNT,
  },
  slab: {
    kind: 'slab',
    name: 'Slab schedule',
    role: 'type',
    element: { kind: 'other', otherKind: 'slab' },
    title: /\bSLABS?\b/,
    headers: has(/^(?=.*\bSLAB\b)(?=.*\b(THICK(NESS)?|THK\.?)\b)/),
    sides: 'plan',
    measures: { sides: [['Thickness', 'thickness']] },
    takeoff: CONDITIONS,
  },
  wall: {
    kind: 'wall',
    name: 'Wall schedule',
    role: 'type',
    element: { kind: 'wall-type' },
    title: /\bWALLS?\b/,
    headers: has(/^(?=.*\bWALL\b)(?=.*\b(THICK(NESS)?|THK\.?|VERT(ICAL)?|HORIZ(ONTAL)?)\b)/),
    sides: 'plan',
    measures: {
      sides: [
        ['Thickness', 'thickness'],
        ['Height', 'height'],
        ['Length', 'length'],
      ],
    },
    takeoff: CONDITIONS,
  },
  'grade-beam': {
    kind: 'grade-beam',
    name: 'Grade beam schedule',
    role: 'element',
    element: { kind: 'other', otherKind: 'grade beam' },
    title: /\bGRADE BEAMS?\b|\bG\.B\.(?=\s)/,
    headers: has(/\bGRADE BEAM\b/),
    sides: 'plan',
    measures: {
      sides: [
        ['Width', 'width'],
        ['Depth', 'depth'],
        ['Length', 'length'],
      ],
      plan: ['width', 'length'],
      vertical: 'depth',
    },
    takeoff: LINEAR,
  },
  pile: {
    kind: 'pile',
    name: 'Pile schedule',
    role: 'element',
    element: { kind: 'other', otherKind: 'pile' },
    title: /\bPILES?\b|\bPIERS?\b|\bCAISSONS?\b|\bDRILLED SHAFTS?\b|\bCIDH\b/,
    headers: has(/\bPILE\b|\bPIER\b|\bCAISSON\b/),
    sides: 'plan',
    measures: {
      sides: [
        ['Diameter', 'diameter'],
        ['Length', 'length'],
      ],
      round: 'diameter',
      vertical: 'length',
    },
    takeoff: COUNT,
  },
  'drawing-list': {
    kind: 'drawing-list',
    name: 'Drawing list',
    role: 'meta',
    element: null,
    title: /\bDRAWING (LIST|INDEX)\b|\bSHEET (LIST|INDEX)\b|\b(LIST|INDEX) OF (DRAWINGS|SHEETS)\b/,
    key: /\b(SHEET|DWG\.?|DRAWING) ?(NO\.?|NUMBER|#)$|^(NUMBER|NO\.?|#)$/,
    headers: has(
      /^(?=.*\b(SHEET|DWG\.?|DRAWING) ?(NO\.?|NUMBER|#)(?= |$))(?=.*\b(SHEET (NAME|TITLE)|TITLE|DESCRIPTION|DRAWING (NAME|TITLE))\b)/,
    ),
    sides: 'plan',
    measures: { sides: [] },
    takeoff: { recipe: 'check', usedFor: 'Checks the sheets found' },
  },
  'bar-bending': {
    kind: 'bar-bending',
    name: 'Bar bending schedule',
    role: 'element',
    element: { kind: 'other', otherKind: 'rebar' },
    title:
      /\bBAR BENDING\b|\bBENDING SCHEDULE\b|\bBAR (LIST|SCHEDULE)\b|\bREBAR (LIST|SCHEDULE)\b|\bREINFORCING (BAR|STEEL) (LIST|SCHEDULE)\b/,
    headers: has(/^(?=.*\bMARK\b)(?=.*\bSHAPE( CODE)?\b)/),
    // Bar marks are on the shop drawings' details, not tagged once per bar on the plans.
    tagged: false,
    sides: 'plan',
    measures: { sides: [], bars: true },
    takeoff: REFERENCE,
  },
  generic: {
    kind: 'generic',
    name: 'Generic table',
    role: 'reference',
    element: null,
    sides: 'tall',
    measures: SECTION,
    takeoff: { recipe: 'none', usedFor: 'Not used' },
  },
}

/**
 * The order titles are tested in: the first build's (HARDWARE before DOOR: "DOOR HARDWARE
 * SCHEDULE"; FOOTING before COLUMN: "COLUMN FOOTING SCHEDULE"), with the drawing list and bar
 * bending first and grade beams and piles before columns and beams ("GRADE BEAM SCHEDULE").
 */
export const TITLE_ORDER: readonly ScheduleKind[] = [
  'drawing-list',
  'bar-bending',
  'hardware',
  'finish',
  'door',
  'window',
  'footing',
  'grade-beam',
  'pile',
  'column',
  'beam',
  'slab',
  'room',
  'wall',
  'fixture',
  'equipment',
]

/** The order header words are tested in: the first build's, then `DI-10`'s kinds. */
export const HEADER_ORDER: readonly ScheduleKind[] = [
  'column',
  'hardware',
  'finish',
  'door',
  'window',
  'beam',
  'footing',
  'room',
  'fixture',
  'equipment',
  'drawing-list',
  'bar-bending',
  'grade-beam',
  'pile',
  'slab',
  'wall',
]

/** A kind's entry: `generic` for a name the registry does not know. */
export const scheduleKindDef = (kind: string | null | undefined): ScheduleKindDef =>
  SCHEDULE_KIND_DEFS[(kind ?? '') as ScheduleKind] ?? SCHEDULE_KIND_DEFS.generic

/**
 * Which recipes the app offers for takeoff now: one line each, apart from the kinds. `conditions`
 * stays off until its own delivery; `none` and `check` take nothing off.
 */
export const RECIPE_OFFERED: Readonly<Record<TakeoffRecipe, boolean>> = {
  linear: true,
  count: true,
  conditions: false,
  none: false,
  check: false,
}

/** Whether `kind` can be taken off now: its recipe is offered. */
export const scheduleKindOffered = (
  kind: string | null | undefined,
  offered: Readonly<Record<TakeoffRecipe, boolean>> = RECIPE_OFFERED,
): boolean => offered[scheduleKindDef(kind).takeoff.recipe]

/** Used for of a counted kind while `count` is not offered: the index counts its tags already. */
export const COUNT_NOT_OFFERED_USED_FOR = 'Tags counted, takeoff not yet offered'

/** Used for of a table with no kind. */
export const NO_KIND_USED_FOR = 'Not used, no kind set'

/**
 * The Tables tab's Used for: the kind's words, or what is true before its recipe is offered. A
 * kind the registry does not know reads as `generic`.
 */
export function scheduleKindUsedFor(
  kind: string | null | undefined,
  offered: Readonly<Record<TakeoffRecipe, boolean>> = RECIPE_OFFERED,
): string {
  if (!kind) return NO_KIND_USED_FOR
  const { recipe, usedFor } = scheduleKindDef(kind).takeoff
  return recipe === 'count' && !offered.count ? COUNT_NOT_OFFERED_USED_FOR : usedFor
}

/** Whether `kind` is a kind of the registry. */
export const isScheduleKind = (kind: string | null | undefined): kind is ScheduleKind =>
  !!kind && Object.hasOwn(SCHEDULE_KIND_DEFS, kind)

/**
 * The kind whose rows are elements of `elementKind` (and `otherKind`): the first of the registry,
 * or null (an element found by the agent with no schedule kind of its own).
 */
export function scheduleKindOfElement(
  elementKind: string,
  otherKind?: string,
): ScheduleKindDef | null {
  for (const kind of SCHEDULE_KINDS) {
    const element = SCHEDULE_KIND_DEFS[kind].element
    if (element?.kind !== elementKind) continue
    if (element.kind === 'other' && element.otherKind !== otherKind) continue
    return SCHEDULE_KIND_DEFS[kind]
  }
  return null
}
