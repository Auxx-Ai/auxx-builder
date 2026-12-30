/**
 * The rows of Add takeoff categories…, from the plan the commands answer (`planTakeoffCategories`),
 * and what the ticks hand to Apply. Pure.
 */
import type { TakeoffCategoriesInput, TakeoffCategoriesPlan } from '../commands/view-categories'
import type { PdfViewTag } from '../model/zone'

/** A row: a field by view's tag, or the areas' zones. */
export type TakeoffCategoryRowKey = PdfViewTag | 'areas'

export const AREAS_ROW: TakeoffCategoryRowKey = 'areas'

/** One line of the dialog. */
export interface TakeoffCategoryRow {
  key: TakeoffCategoryRowKey
  name: string
  /** "14 values". */
  valuesText: string
  /** "212 views". */
  placesText: string
  /** The values or areas, shown beside the counts. */
  names: readonly string[]
  /** Ticked at opening. */
  start: boolean
  /** Why it starts unticked, or why it cannot be ticked. */
  reason: string | null
  /** It cannot be applied (`reason` says why). */
  refused: boolean
  /** Unused choices Remove unused may take. */
  unused: readonly string[]
  /** Unused choices someone set up (a swatch and so on), which stay. */
  unusedKept: readonly string[]
  /** It replaces this many by-view values already there. */
  replaced: number
  /** Zones left out, each naming its area and sheet. */
  skipped: readonly { name: string; where: string; reason: string }[]
}

const counted = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** The reason an Aspect of General alone starts unticked. */
export const ASPECT_GENERAL_ONLY_REASON =
  'Every plan is General, so this has nothing to tell apart.'

/**
 * The dialog's rows. A field no view gives a value is not listed; `generalName` is the aspect list's
 * name for General.
 */
export function takeoffCategoryRows(
  plan: TakeoffCategoriesPlan,
  generalName: string,
): TakeoffCategoryRow[] {
  const rows: TakeoffCategoryRow[] = []
  for (const { input, report, refusal } of plan.categories) {
    if (report && !report.views) continue
    const generalOnly =
      input.tag === 'aspect' && report?.inUse.length === 1 && report.inUse[0] === generalName
    rows.push({
      key: input.tag,
      name: input.setName,
      valuesText:
        input.tag === 'aspect'
          ? `${input.values.length} in use`
          : counted(input.values.length, 'value'),
      placesText: counted(report?.views ?? 0, input.tag === 'discipline' ? 'sheet' : 'view'),
      names: input.values,
      start: !refusal && !generalOnly,
      reason: refusal ?? (generalOnly ? ASPECT_GENERAL_ONLY_REASON : null),
      refused: !!refusal,
      unused: report?.unused ?? [],
      unusedKept: report?.unusedKept ?? [],
      replaced: report?.replaced ?? 0,
      skipped: [],
    })
  }
  if (plan.areas) {
    const { report, refusal } = plan.areas
    const zones = (report?.added ?? 0) + (report?.updated ?? 0)
    if (refusal || zones || report?.skipped.length) {
      const names = report?.areaNames ?? []
      rows.push({
        key: AREAS_ROW,
        name: 'Areas',
        valuesText: counted(names.length, 'area'),
        placesText: counted(zones, 'zone'),
        names,
        start: !refusal && zones > 0,
        reason: refusal,
        refused: !!refusal,
        unused: [],
        unusedKept: [],
        replaced: 0,
        skipped: report?.skipped ?? [],
      })
    }
  }
  return rows
}

/** What a row is ticked as: the user's tick, else how it starts. */
export const rowTicked = (
  row: TakeoffCategoryRow,
  ticks: ReadonlyMap<TakeoffCategoryRowKey, boolean>,
) => !row.refused && (ticks.get(row.key) ?? row.start)

/**
 * What Apply hands the command: the ticked rows, with Remove unused on those it is ticked for. A
 * field unticked for its values alone can still have its unused choices removed only by ticking it.
 */
export function chosenTakeoffCategories(
  input: TakeoffCategoriesInput,
  rows: readonly TakeoffCategoryRow[],
  ticks: ReadonlyMap<TakeoffCategoryRowKey, boolean>,
  removeUnused: ReadonlySet<TakeoffCategoryRowKey>,
): TakeoffCategoriesInput {
  const ticked = new Set(rows.filter((row) => rowTicked(row, ticks)).map((row) => row.key))
  return {
    ...input,
    categories: input.categories
      .filter((category) => ticked.has(category.tag))
      .map((category) =>
        removeUnused.has(category.tag) ? { ...category, removeUnused: true } : category,
      ),
    areas: ticked.has(AREAS_ROW) ? input.areas : [],
  }
}

/** The footer's words: what a re-run replaces, and where the rest stays. */
export function takeoffCategoriesReplaceNote(
  rows: readonly TakeoffCategoryRow[],
  ticks: ReadonlyMap<TakeoffCategoryRowKey, boolean>,
  partial: boolean,
): string | null {
  const names = rows
    .filter((row) => rowTicked(row, ticks) && row.replaced > 0)
    .map((row) => row.name)
  if (!names.length) return null
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
  return partial
    ? `Replaces the existing by-view values of ${list} in this scope; the rest keep theirs.`
    : `Replaces the existing by-view values of ${list}.`
}
