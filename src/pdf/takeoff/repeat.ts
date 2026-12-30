/**
 * The Repeat factor (stream G): ×N on every quantity of a part, in the Summary, the Markups List
 * totals, `get_takeoff` and the quantity port. Its value comes from the one order (`fieldValue(…,
 * REPEAT_FIELD_ID, part)`), so a zone, a choice it brings ("Typical L3–L11" brings ×9), a hand
 * value or a default sets it. It multiplies with Levels copies (F11), which stay separate rows.
 * Replaces the per-set multipliers of `multiplier.ts`, which multiplied each other; Repeat is one
 * field, and `multiplier.ts` now reads it.
 *
 * - **Factor.** A finite number of at least 0 (0 takes a part out of the totals); anything else,
 *   "(No value)" included, counts once. A field that does not reach the object (U5) counts once.
 * - **Copies** (F11). A choice field with several values in `copies` mode (Levels) makes each value
 *   a whole copy of the item: the item counts once per value, each copy at its own Repeat. A copy
 *   whose value brings Repeat ("Typical" brings ×9) keeps that factor; the others keep the part's.
 *   ×9 at two levels counts 18. Two copies fields multiply (each pair of values is a copy).
 * - **Fast path.** A document where nothing can set Repeat and no field makes copies counts every
 *   part once without asking the resolver (`repeatsAtAll`, memoized per document object).
 */
import { isLevelsField } from '../../project-records/fixed-fields'
import { isFieldNames } from '../model/field'
import { countRecordOf } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import {
  isFieldFormula,
  type PdfField,
  type PdfFieldPart,
  type PdfFieldResolved,
  type PdfFieldPlaceValues,
  type PdfFieldValues,
  REPEAT_FIELD_ID,
} from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { categoryKey } from '../model/zone'
import { fieldCopyOf, fieldValue, markupAsFieldCopy } from './field-values'

type RepeatDocument = Pick<PdfDocument, 'records' | 'pages'>

/** A resolved Repeat value as a factor: a finite number ≥ 0, else 1. */
export function repeatFactorOfValue(resolved: Pick<PdfFieldResolved, 'value' | 'notUsed'>): number {
  if (resolved.notUsed) return 1
  const value = resolved.value
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 1
}

const holdsRepeat = (values: PdfFieldPlaceValues | undefined): boolean =>
  !!values && Object.hasOwn(values, REPEAT_FIELD_ID)

const markupsCache = new WeakMap<readonly PdfMarkup[], boolean>()

/**
 * Whether a markup holds Repeat: by hand, on a count item group or a Linear's segment, or as a zone's
 * value.
 */
function markupsHoldRepeat(markups: readonly PdfMarkup[]): boolean {
  let found = markupsCache.get(markups)
  if (found === undefined) {
    found = markups.some((markup) => {
      const own = markup as {
        fields?: PdfFieldValues
        zoneFields?: PdfFieldPlaceValues
        geometry?: {
          itemGroups?: readonly { fields?: PdfFieldValues }[]
          points?: readonly { segment?: { fields?: PdfFieldValues } }[]
        }
      }
      return (
        holdsRepeat(own.fields) ||
        holdsRepeat(own.zoneFields) ||
        !!own.geometry?.itemGroups?.some((group) => holdsRepeat(group.fields)) ||
        (markup.kind === 'measure-polylength' &&
          !!own.geometry?.points?.some((vertex) => holdsRepeat(vertex.segment?.fields)))
      )
    })
    markupsCache.set(markups, found)
  }
  return found
}

/**
 * Whether anything in `document` can set Repeat (`repeatFactorOf` other than 1): a value by hand, a
 * count item's, a zone's, a choice that brings it, or a condition's or family's default. The markup
 * scan is memoized per markup list.
 */
export const repeatsAtAll = (document: Pick<PdfDocument, 'records'>): boolean =>
  repeatInSetup(document) || markupsHoldRepeat(document.records.markups)

/** The last answer per setup lists: `repeatsAtAll` is asked per object, and the lists are new after an edit. */
const repeatInLists = new WeakMap<object, { lists: readonly unknown[]; found: boolean }>()

/** Repeat set by the setup: a choice that brings it, a condition's or a family's default. */
function repeatInSetup(document: Pick<PdfDocument, 'records'>): boolean {
  const records = document.records
  const lists = [records.fields, records.measurementTypes, records.takeoffFolders]
  const kept = repeatInLists.get(records.measurementTypes)
  if (kept?.lists.every((list, i) => list === lists[i])) return kept.found
  const found =
    (records.fields ?? []).some((field) => field.choices?.some((c) => holdsRepeat(c.brings))) ||
    records.measurementTypes.some((type) => !!type.fieldDefaults?.[REPEAT_FIELD_ID]) ||
    records.takeoffFolders.some((folder) => !!folder.family?.fieldDefaults?.[REPEAT_FIELD_ID])
  repeatInLists.set(records.measurementTypes, { lists, found })
  return found
}

/** The fields that copy an object (F11, PLV1): the system Levels field, by its id. */
export function copiesFields(document: Pick<PdfDocument, 'records'>): PdfField[] {
  return (document.records.fields ?? []).filter(isLevelsField)
}

/** Whether anything in `document` can count a part more than once (Repeat or copies). */
export const countsMoreThanOnce = (document: Pick<PdfDocument, 'records'>): boolean =>
  repeatsAtAll(document) || copiesFields(document).length > 0

/**
 * The record and part the resolver is asked for `markup`: a count item piece at a point is its
 * count at that point; a piece as a whole is asked as itself (F17: its group's values are level 1).
 */
export function fieldTargetOf(
  markup: PdfMarkup,
  part: PdfFieldPart | undefined,
): { markup: PdfMarkup; part: PdfFieldPart | undefined } {
  // A piece without a point is asked as itself: its group is level 1 and it lies where its own
  // points lie, as the same items drawn as a count of their own would.
  if (part?.pointIndex === undefined) return { markup, part }
  // The count at the point, read as the copy the piece was (`markupAsCopy`).
  return { markup: markupAsFieldCopy(countRecordOf(markup), fieldCopyOf(markup)), part }
}

/** The Repeat value of `part` of `markup` as the resolver gives it. */
export function repeatResolved(
  document: RepeatDocument,
  markup: PdfMarkup,
  part?: PdfFieldPart,
): PdfFieldResolved {
  const target = fieldTargetOf(markup, part)
  return fieldValue(document, target.markup, REPEAT_FIELD_ID, target.part)
}

/** The Repeat factor of `part` of `markup` (the whole object when absent): 1 when none. */
export function repeatFactorOf(
  document: RepeatDocument,
  markup: PdfMarkup,
  part?: PdfFieldPart,
): number {
  if (!repeatsAtAll(document)) return 1
  return repeatFactorOfValue(repeatResolved(document, markup, part))
}

/** How a factor shows on labels and in the origin tooltip: "×9", "×2.5"; '' for 1. */
export function repeatText(factor: number): string {
  if (!Number.isFinite(factor) || factor === 1) return ''
  return `×${Number(factor.toFixed(4))}`
}

/** The names a copies field holds for `part` of `markup` (none: the item is one copy). */
export function copiesOf(
  document: RepeatDocument,
  markup: PdfMarkup,
  fieldId: string,
  part?: PdfFieldPart,
): string[] {
  const target = fieldTargetOf(markup, part)
  const resolved = fieldValue(document, target.markup, fieldId, target.part)
  if (resolved.notUsed) return []
  const value = resolved.value
  const names = isFieldNames(value) ? value : typeof value === 'string' ? [value] : []
  // One copy per value: the same name twice is one copy.
  const seen = new Set<string>()
  return names.filter((name) => {
    const key = categoryKey(name)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * One copy a part stands for, by copies field id: the value's name. A field missing from it counts
 * every value the part holds there.
 */
export type RepeatCopy = Readonly<Record<string, string>>

/**
 * What `part` of `markup` counts: its Repeat factor times its copies (F11, F18). With `copy`, only
 * that copy of each field it names (a row per level); every value of the other copies fields. Each
 * copy keeps its own Repeat: when the part's Repeat was brought by a copies field's value, a copy
 * reads the factor its own value brings (none: once), else the part's.
 */
export function partCountFactor(
  document: RepeatDocument,
  markup: PdfMarkup,
  part?: PdfFieldPart,
  copy?: RepeatCopy,
): number {
  const fields = copiesFields(document)
  const repeats = repeatsAtAll(document)
  if (!repeats && !fields.length) return 1
  const resolved = repeats ? repeatResolved(document, markup, part) : null
  const base = resolved ? repeatFactorOfValue(resolved) : 1
  // Each copies field's counted values (one when `copy` names it, none held: one copy as is).
  const counted = fields.map((field) => {
    const named = copy?.[field.id]
    if (named !== undefined) return { field, names: [named] }
    const names = copiesOf(document, markup, field.id, part)
    return { field, names }
  })
  const broughtBy = resolved?.broughtBy?.fieldId
  const bringing = counted.find(({ field }) => field.id === broughtBy)
  let others = 1
  for (const entry of counted) if (entry !== bringing) others *= Math.max(1, entry.names.length)
  // A part taken out (×0), or Repeat not brought by a copy's value: every copy at the part's factor.
  if (!bringing || !bringing.names.length || base === 0) return base * others
  // The copies field whose value brought Repeat: each copy at the factor its own value brings.
  let sum = 0
  for (const name of bringing.names) sum += broughtRepeat(bringing.field, name) ?? 1
  return sum * others
}

/** The Repeat a choice of `field` brings (F7), as a factor; undefined when it brings none. */
function broughtRepeat(field: PdfField, name: string): number | undefined {
  const key = categoryKey(name)
  const choice = field.choices?.find((candidate) => categoryKey(candidate.name) === key)
  if (!choice?.brings || !Object.hasOwn(choice.brings, REPEAT_FIELD_ID)) return undefined
  const brought = choice.brings[REPEAT_FIELD_ID]
  // F25: Repeat takes values only; validation refuses a formula.
  return isFieldFormula(brought) ? undefined : repeatFactorOfValue({ value: brought })
}

/**
 * The copy every one of `portions` stands for (F11: a row per level), when they agree; undefined
 * for none or a mix (every copy).
 */
export function portionsCopy(
  portions: readonly { copies?: RepeatCopy }[] | undefined,
): RepeatCopy | undefined {
  const [first] = portions ?? []
  if (!first?.copies || !Object.keys(first.copies).length) return undefined
  const key = JSON.stringify(first.copies)
  return portions!.every((portion) => JSON.stringify(portion.copies ?? {}) === key)
    ? first.copies
    : undefined
}

/**
 * `markup` as copy `copy` reads it (F11, F7): each copies field the copy names holds only the
 * copy's value, whatever level gives it (by hand, a zone, a view, a default), so what that value
 * brings (a level's Floor height) is the copy's own, not the first level's
 * (`markupAsFieldCopy`). `markup` itself for no copy.
 */
export function markupAsCopy(markup: PdfMarkup, copy: RepeatCopy | undefined): PdfMarkup {
  return markupAsFieldCopy(markup, copy)
}

/**
 * Whether `copy` is the first copy of `markup` (WB45, WB53: a wall template is one wall's, counted
 * on its first level): each copies field it names at the first of the values held, in the field's
 * choice order. No copy named: the whole object, which holds the first.
 */
export function isFirstCopy(
  document: RepeatDocument,
  markup: PdfMarkup,
  copy: RepeatCopy | undefined,
  part?: PdfFieldPart,
): boolean {
  if (!copy) return true
  for (const field of copiesFields(document)) {
    const named = copy[field.id]
    if (named === undefined) continue
    const held = copiesOf(document, markup, field.id, part)
    const order = (field.choices ?? []).map((choice) => categoryKey(choice.name))
    const rank = (name: string) => {
      const at = order.indexOf(categoryKey(name))
      return at < 0 ? order.length : at
    }
    const first = [...held].sort((a, b) => rank(a) - rank(b))[0]
    if (first !== undefined && categoryKey(first) !== categoryKey(named)) return false
  }
  return true
}

/**
 * WB45, WB53: the share of what `part` of `markup` counts (`partCountFactor`, with `copy`) that its
 * first level holds, so a formula's `[First level count]` and `[Edge length · F: C]` read what the
 * port's measures give (`firstLevelCount` in `measures.ts`, `markupEdgePieces`) once the factor
 * multiplies them: 0 for a copy that is not the first; for the whole object, the first copy's
 * factor over every copy's (1 with one level or none). `edges`: an edge's tags count Repeat times
 * only, at most what the part counts. A part counted 0 times keeps 1 (it counts nothing anyway).
 */
export function firstLevelShare(
  document: RepeatDocument,
  markup: PdfMarkup,
  part: PdfFieldPart | undefined,
  copy: RepeatCopy | undefined,
  edges = false,
): number {
  if (!countsMoreThanOnce(document)) return 1
  if (!isFirstCopy(document, markup, copy, part)) return 0
  const every = partCountFactor(document, markup, part, copy)
  if (!(every > 0)) return 1
  if (edges) return Math.min(every, repeatFactorOf(document, markup, part)) / every
  const levels = copiesFields(document)
    .map((field) => ({ field, names: copiesOf(document, markup, field.id, part) }))
    .find((entry) => entry.names.length > 1)
  if (!levels || copy?.[levels.field.id] !== undefined) return 1
  const fieldId = levels.field.id
  const first =
    levels.names.find((name) => isFirstCopy(document, markup, { [fieldId]: name }, part)) ??
    levels.names[0]
  return partCountFactor(document, markup, part, { [fieldId]: first }) / every
}
