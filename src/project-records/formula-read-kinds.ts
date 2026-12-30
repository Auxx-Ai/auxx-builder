/**
 * What a takeoff formula's names read as, for the unit check (`src/formula/formula-units.ts`): a
 * field by its kind and what it measures, the built-in measures and sizes by name. Shared by the
 * PDF app's check, the book's check and the upgrades, which may not import each other. Pure;
 * imports only `src/formula` and its neighbours `fixed-fields.ts`, `hole-measures.ts` and
 * `tag-reads.ts`.
 *
 * Its `workItem` mode is a work item's formula's: a number field reads in the unit it is written in
 * (`lb/sf`), a work item in its own unit, a yes/no field as a plain number, and the dimensions are
 * told by `workItemUnit`'s registry. The formula box's words for a name
 * (`unknownFormulaNameMessage`, `readsZeroMessage`) are here too, so the book and the PDF say them
 * alike.
 */
import { FIELD_FORMULA_SYNTAX } from '../formula/condition-formula'
import { parseFormula } from '../formula/formula'
import {
  checkFormulaUnits,
  type FormulaReadKind,
  takeoffQuantityUnit,
  type TakeoffBaseQuantity,
} from '../formula/formula-units'
import { workItemUnit, workItemUnitCode } from '../formula/work-item-units'
import { thicknessAlias } from './fixed-fields'
import { HOLE_MEASURE_QUANTITIES, holeValueMeasureKind } from './hole-measures'

/** Every built-in name a formula reads, as it holds it; a test holds this to the measure lists. */
const BUILT_IN_KINDS: Readonly<Record<TakeoffBaseQuantity | 'plain', readonly string[]>> = {
  length: [
    'Length',
    'Perimeter',
    'Object Length',
    'Object Perimeter',
    'Section width',
    'Section length',
    'Section diameter',
    'Long side',
    'Short side',
    'Section perimeter',
    'Attached length',
    'Footprint perimeter',
    'Outer perimeter',
    'Hole perimeter',
    'Total perimeter',
    'Thickness',
    'Depth',
    'Height',
    'Deduct',
    'Width',
    // PLV17: what a copy's level reads, in mm.
    'Level height',
    'Level deduct',
  ],
  area: [
    'Area',
    'Object Area',
    'Plan area',
    'Enclosed area',
    'Footprint area',
    'Hole area',
    'Solid area',
    'Bottom area',
    'Side area',
    'Section area',
    'Wall area',
    'Contact area',
    'Wall deduction',
  ],
  volume: ['Volume'],
  // WB45, WB53: a count on its first level, once, as the port measures it.
  count: ['Count', 'Object Count', 'Segments', 'Hole count', 'First level count'],
  plain: ['Repeat', 'Waste', 'Level has deduct'],
}

const fold = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

const BUILT_IN: ReadonlyMap<string, FormulaReadKind> = new Map(
  (Object.keys(BUILT_IN_KINDS) as (keyof typeof BUILT_IN_KINDS)[]).flatMap((kind) =>
    BUILT_IN_KINDS[kind].map(
      (name) => [fold(name), kind === 'plain' ? {} : takeoffQuantityUnit(kind)] as const,
    ),
  ),
)

/**
 * What a measure by value reads as (HF-0 item 5), by its form alone: the book and the upgrades hold
 * no drawing, and `[Area] + [Hole area · Hole type: Blockout]` is an area.
 */
function byValueReadKind(name: string): FormulaReadKind | undefined {
  const hole = holeValueMeasureKind(name)
  if (hole) return takeoffQuantityUnit(HOLE_MEASURE_QUANTITIES[hole])
  return fold(name).startsWith('edge length ·') ? takeoffQuantityUnit('length') : undefined
}

/** What a built-in name reads as; undefined for any other name. */
export const builtInReadKind = (name: string): FormulaReadKind | undefined =>
  BUILT_IN.get(fold(name)) ?? byValueReadKind(name)

/** The parts of a field the kind of its reads takes. */
export interface ReadKindField {
  id: string
  kind: string
  quantity?: string
  /** Read in the `workItem` mode only: a number's written unit. */
  unit?: string
  /** Read in the `workItem` mode only: a work item converts to its own unit. */
  workItem?: unknown
}

/** How `formulaReadKinds` reads. */
export interface FormulaReadKindsOptions {
  /** A work item's formula (WE29): see the header. Absent: PO32 to PO35 as they are. */
  workItem?: boolean
  /** A name that reads 1 or 0 with no field of its own: a tag read (WE28, `tagReadRef`). */
  isTagRead?: (name: string) => boolean
}

const QUANTITIES: ReadonlySet<string> = new Set(['length', 'area', 'volume', 'count'])

/**
 * `kindOf` for `checkFormulaUnits`. `fieldNamed` finds a field of the name in this context;
 * `formulaOf` gives the formula a plain number field holds here, whose kind is the field's. A field
 * read through a cycle, or whose formula cannot be told, is unknown, and so refuses nothing.
 */
export function formulaReadKinds<Field extends ReadKindField>(
  fieldNamed: (name: string) => Field | undefined,
  formulaOf: (field: Field) => string | undefined,
  options?: FormulaReadKindsOptions,
): (name: string) => FormulaReadKind {
  const busy = new Set<string>()
  const workItem = !!options?.workItem
  const written = (field: Field): FormulaReadKind | undefined => {
    const code = workItem ? workItemUnitCode(field.unit) : undefined
    return code ? { [code]: 1 } : undefined
  }
  const ofField = (field: Field): FormulaReadKind => {
    if (field.kind === 'length') return takeoffQuantityUnit('length')
    if (workItem && field.kind === 'boolean') return {}
    if (field.kind !== 'number') return 'unknown'
    if (field.quantity && QUANTITIES.has(field.quantity))
      return takeoffQuantityUnit(field.quantity as TakeoffBaseQuantity)
    // WE29: a work item's number is in its own unit, converted as written.
    if (field.workItem !== undefined) {
      const own = written(field)
      if (own) return own
    }
    const text = formulaOf(field)
    if (text === undefined) return written(field) ?? {}
    if (busy.has(field.id)) return 'unknown'
    const parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
    if (!parsed.ok) return 'unknown'
    busy.add(field.id)
    const check = checkFormulaUnits(parsed.ast, kindOf, workItem ? { units: workItemUnit } : {})
    busy.delete(field.id)
    return check.ok ? check.unit : 'unknown'
  }
  const kindOf = (name: string): FormulaReadKind => {
    const field = fieldNamed(name) ?? fieldNamed(thicknessAlias(name) ?? name)
    if (field) return ofField(field)
    const built = builtInReadKind(name)
    if (built) return built
    if (options?.isTagRead?.(name)) return {}
    // `[Depth min]`: an end of a size reads as the size.
    const range = /^(.+) (?:min|max)$/i.exec(name.trim())
    return range ? kindOf(range[1]) : 'unknown'
  }
  return kindOf
}

/** Edit distance of two names, folded, at most `limit + 1` (no need to count further). */
function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let previous = Array.from({ length: b.length + 1 }, (_, at) => at)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    let least = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + cost)
      least = Math.min(least, row[j])
    }
    if (least > limit) return limit + 1
    previous = row
  }
  return previous[b.length]
}

/**
 * The name of `names` nearest `name` by edit distance (case and spaces aside), when it is close: at most
 * two edits, and fewer than a third of the name. Null when none is.
 */
export function nearestFormulaName(name: string, names: Iterable<string>): string | null {
  const key = fold(name)
  const limit = Math.min(2, Math.floor(key.length / 3))
  if (limit < 1) return null
  let best: { name: string; distance: number } | null = null
  for (const each of names) {
    const away = distance(key, fold(each), limit)
    if (away <= limit && away > 0 && (!best || away < best.distance))
      best = { name: each, distance: away }
  }
  return best?.name ?? null
}

/**
 * The formula box's words for a name with nothing behind it (mockup, cases, screen A): "No field or
 * measure named Thicknes on this tab. Did you mean Thickness?", the nearest of `names` only when close
 * (`nearestFormulaName`). `where`: "on this tab" in the book; the PDF's dialogs say "here".
 */
export function unknownFormulaNameMessage(
  name: string,
  names: Iterable<string>,
  where = 'on this tab',
): string {
  const near = nearestFormulaName(name, names)
  return `No field or measure named ${name.trim()} ${where}.${near ? ` Did you mean ${near}?` : ''}`
}

/** How a drawing kind reads after "drawn as". */
const DRAWN_AS_WORDS: Readonly<Record<string, string>> = {
  'measure-area': 'an area',
  'measure-perimeter': 'a perimeter',
  'measure-polylength': 'a line',
  'measure-count': 'a count',
  area: 'an area',
  perimeter: 'a perimeter',
  linear: 'a line',
  count: 'a count',
}

/**
 * The formula box's words for a measure some of the families' kinds cannot have
 * (`measureOutsideKind`): "Reads 0 where it does not apply: a row drawn as an area has no Length. A
 * required size left blank still leaves the row blank." `kinds`: the kinds without it.
 */
export function readsZeroMessage(measure: string, kinds: readonly string[]): string {
  const words = [...new Set(kinds.map((kind) => DRAWN_AS_WORDS[kind] ?? kind))]
  const drawn = words.length
    ? words.length === 1
      ? words[0]
      : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`
    : 'some kinds'
  return `Reads 0 where it does not apply: a row drawn as ${drawn} has no ${measure.trim()}. A required size left blank still leaves the row blank.`
}

/**
 * The built-in measures each drawing kind has, by name: a copy of `MEASURE_KEYS_OF_KIND` with
 * `MEASURE_FIELD_NAMES` (`src/pdf/model/field.ts`) for the book, which may not import the PDF app; a
 * test holds `measureOutsideDrawnAs` equal to `measureOutsideKind`.
 */
const MEASURES_OF_KIND: Readonly<Record<string, readonly string[]>> = {
  area: [
    'Area',
    'Perimeter',
    'Object Area',
    'Object Perimeter',
    'Solid area',
    'Footprint area',
    'Footprint perimeter',
    'Bottom area',
    'Side area',
  ],
  perimeter: ['Perimeter', 'Length', 'Area', 'Object Perimeter', 'Object Length', 'Object Area'],
  linear: ['Length', 'Object Length', 'Solid area'],
  count: [
    'Count',
    'Object Count',
    'Drawn shape',
    'Section width',
    'Section length',
    'Section diameter',
    'Long side',
    'Short side',
    'Section area',
    'Section perimeter',
    'Solid area',
    'Footprint area',
    'Footprint perimeter',
  ],
}

/** Every built-in measure's name (`MEASURE_FIELD_NAMES`), folded. */
const MEASURE_NAMES: ReadonlySet<string> = new Set(Object.values(MEASURES_OF_KIND).flat().map(fold))

/** A drawing kind in the book's words (`TakeoffDrawnAs`) from either form (`measure-area`, `area`). */
const DRAWN_AS_OF_KIND: Readonly<Record<string, string>> = {
  'measure-area': 'area',
  'measure-perimeter': 'perimeter',
  'measure-polylength': 'linear',
  'measure-count': 'count',
}

/**
 * Whether `name` is a built-in measure a row drawn as `kind` (`area`, `linear`, …, or the PDF's
 * `measure-area`) cannot have, so it reads 0 there (`measureOutsideKind`, the PDF's rule).
 */
export function measureOutsideDrawnAs(name: string, kind: string | undefined): boolean {
  if (!kind) return false
  const drawnAs = DRAWN_AS_OF_KIND[kind] ?? kind
  const measures = MEASURES_OF_KIND[drawnAs]
  // The port's measures a formula reads too: a count's first level, an edge's tag.
  if (fold(name) === fold(FIRST_LEVEL_COUNT_NAME)) return !!measures && drawnAs !== 'count'
  if (fold(name).startsWith('edge length ·') && fold(name).includes(': '))
    return !!measures && drawnAs === 'count'
  if (!MEASURE_NAMES.has(fold(name))) return false
  return !!measures && !measures.some((each) => fold(each) === fold(name))
}

/** `FIRST_LEVEL_COUNT` (`src/agent/core/quantities.ts`), which this file may not import. */
const FIRST_LEVEL_COUNT_NAME = 'First level count'
