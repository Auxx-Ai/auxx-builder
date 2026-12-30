/**
 * The reconciliation of a takeoff import: every stated total of the package (condition × page ×
 * category values, by quantity slot) against the quantities the PDF app itself computes from the
 * imported markups (`measureValue`, the one function behind the Conditions panel, the Summary and
 * the Markups List), within 0.5%. Geometry is never changed to agree. Pure.
 *
 * A slot's measure is compared with the Auxx quantity of the same meaning:
 *
 * | Package measure   | Auxx quantity                                                     |
 * | ----------------- | ----------------------------------------------------------------- |
 * | `length`          | Length                                                            |
 * | `both-faces-area` | 2 × Wall area (OST counts both faces; `relation: 'both-faces'`)   |
 * | `area`            | Area                                                              |
 * | `perimeter`       | Perimeter                                                         |
 * | `volume`          | Volume (an area's depth, a band's thickness × height, a sized count) |
 * | `contact-area`    | Contact area (a sized count)                                      |
 * | `count`           | Count                                                             |
 * | `unknown:<code>`  | not comparable                                                    |
 *
 * Where the PDF has no such quantity (a volume without a thickness) a stated 0 is `ok` (both
 * zero) and any other value `not-comparable`.
 */
import type { PkgCondition, TakeoffMeasure, TakeoffPackage } from '../../../import/takeoff-package'
import { MM_PER_INCH } from '../../../units/length'
import type { PdfDocument } from '../../model/document'
import type { PdfMeasurementMarkup } from '../../model/markup'
import { isTakeoffKind } from '../../model/takeoff'
import type { RealQuantities } from '../../measure/quantities'
import { isMeasurementMarkup, measureValue } from '../../measure/scale'
import { countItemPieces } from '../../model/count-geometry'
import { categoryValueKey } from './conditions'
import type { TakeoffImportIds } from './plan'

/** OI6: a difference above this (relative) is flagged. */
export const TAKEOFF_RECONCILE_TOLERANCE = 0.005

export type TakeoffReconcileStatus = 'ok' | 'flag' | 'not-comparable'

export interface TakeoffReconcileRow {
  conditionKey: string
  conditionName: string
  pageKey: string
  pageName: string
  /** Category value names by set name ("Area" → "L5"). */
  categories: Record<string, string>
  /** Quantity slot, 1 to 3. */
  slot: 1 | 2 | 3
  measure: TakeoffMeasure
  /** In the package's real unit (in, sq in, cu in, each). */
  ost: number
  /** Ours in the same unit; null when the PDF has no such quantity. */
  ours: number | null
  /** (ours − ost) / ost × 100; null when OST is 0 or ours is null. */
  diffPercent: number | null
  status: TakeoffReconcileStatus
  reason?: string
  /** `both-faces`: ours is 2 × the Wall area the PDF shows. */
  relation?: 'both-faces'
  /** Where the markups are: the document key and the markups of the cell. */
  documentKey: string | null
  markupIds: string[]
}

export interface TakeoffReconciliation {
  rows: TakeoffReconcileRow[]
  ok: number
  flagged: number
  notComparable: number
  /** ok / (ok + flagged); 1 with no comparable row. */
  okShare: number
}

/** What the reconciliation reads of a plan or an assembly. */
export interface TakeoffBuilt {
  documents: readonly { key: string; document: PdfDocument }[]
  ids: TakeoffImportIds
}

type Sums = Partial<
  Record<'length' | 'wallArea' | 'area' | 'perimeter' | 'volume' | 'contact' | 'count', number>
>

const IN2 = MM_PER_INCH ** 2
const IN3 = MM_PER_INCH ** 3

function addQuantities(sums: Sums, q: RealQuantities): void {
  const add = (key: keyof Sums, value: number | undefined, per: number) => {
    if (value !== undefined) sums[key] = (sums[key] ?? 0) + value / per
  }
  add('length', q.lengthMm, MM_PER_INCH)
  add('wallArea', q.wallAreaMm2, IN2)
  add('area', q.areaMm2, IN2)
  add('perimeter', q.perimeterMm, MM_PER_INCH)
  add('volume', q.volumeMm3, IN3)
  add('contact', q.contactAreaMm2, IN2)
  add('count', q.count, 1)
}

/** Ours for a measure of `condition`, or null with the reason. */
function oursOf(
  measure: TakeoffMeasure,
  condition: PkgCondition,
  sums: Sums,
): { value: number | null; relation?: 'both-faces'; reason?: string } {
  const pick = (key: keyof Sums, what: string) =>
    sums[key] !== undefined
      ? { value: sums[key] as number }
      : { value: null, reason: `The PDF shows no ${what} for this condition.` }
  switch (measure) {
    case 'length':
      return condition.kind === 'linear' ? pick('length', 'length') : { value: null }
    case 'both-faces-area': {
      const wall = sums.wallArea
      return wall !== undefined
        ? { value: 2 * wall, relation: 'both-faces' }
        : { value: null, reason: 'The PDF shows no wall area (no height).' }
    }
    case 'area':
      return pick('area', 'area')
    case 'perimeter':
      return pick('perimeter', 'perimeter')
    case 'volume':
      return pick('volume', 'volume')
    case 'contact-area':
      return pick('contact', 'contact area')
    case 'count':
      return pick('count', 'count')
    default:
      return { value: null, reason: `OST measure code ${measure.slice(8)} is not decoded.` }
  }
}

const cellKey = (conditionKey: string, pageKey: string, valueKeys: string) =>
  `${conditionKey}\u0001${pageKey}\u0001${valueKeys}`

/** Stated totals of `pkg` against the quantities of the imported markups (module comment). */
export function reconcileTakeoffImport(
  pkg: TakeoffPackage,
  built: TakeoffBuilt,
  tolerance = TAKEOFF_RECONCILE_TOLERANCE,
): TakeoffReconciliation {
  const { ids } = built
  // Reverse maps: PDF ids → package keys.
  const conditionOf = new Map([...ids.conditions].map(([key, id]) => [id, key]))
  const pageOf = new Map([...ids.pages].map(([key, at]) => [at.pageId, key]))
  const setOf = new Map([...ids.sets].map(([key, id]) => [id, key]))
  const valueOf = new Map<string, string>() // `<set key>\u0000<value name>` → value key
  for (const set of pkg.categorySets)
    for (const value of set.values) {
      const name = ids.values.get(categoryValueKey(set.key, value.key))
      if (name !== undefined) valueOf.set(categoryValueKey(set.key, name), value.key)
    }
  const valueKeysOf = (record: Record<string, string>) =>
    Object.entries(record)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([set, value]) => `${set}=${value}`)
      .join('&')

  // Our sums by cell.
  const sums = new Map<string, { sums: Sums; markupIds: string[]; documentKey: string }>()
  for (const { key: documentKey, document } of built.documents)
    for (const markup of document.records.markups) {
      if (!isMeasurementMarkup(markup) || !isTakeoffKind(markup.kind)) continue
      const conditionKey = conditionOf.get(markup.typeId)
      const pageKey = pageOf.get(markup.pageId)
      if (!conditionKey || !pageKey) continue
      // A count's items may hold their own categories, and so belong to other stated totals.
      for (const piece of countItemPieces(markup)) {
        const categories: Record<string, string> = {}
        // The sets are choice fields on the same ids (`TakeoffSetup.fields`); a piece's values by
        // hand are its `fields`, its group's laid over the count's.
        const held = ('fields' in piece && piece.fields) || {}
        for (const [setId, name] of Object.entries(held)) {
          if (typeof name !== 'string') continue
          const setKey = setOf.get(setId)
          const valueKey = setKey && valueOf.get(categoryValueKey(setKey, name))
          if (setKey && valueKey) categories[setKey] = valueKey
        }
        const key = cellKey(conditionKey, pageKey, valueKeysOf(categories))
        const cell = sums.get(key) ?? { sums: {}, markupIds: [], documentKey }
        sums.set(key, cell)
        if (!cell.markupIds.includes(markup.id)) cell.markupIds.push(markup.id)
        const quantities = measureValue(document, piece as PdfMeasurementMarkup).quantities
        if (quantities) addQuantities(cell.sums, quantities)
      }
    }

  const conditions = new Map(pkg.conditions.map((condition) => [condition.key, condition]))
  const pages = new Map(pkg.pages.map((page) => [page.key, page]))
  const setNames = new Map(pkg.categorySets.map((set) => [set.key, set]))
  const rows: TakeoffReconcileRow[] = []
  for (const total of pkg.statedTotals) {
    const condition = conditions.get(total.conditionKey)
    if (!condition) continue
    const cell = sums.get(cellKey(total.conditionKey, total.pageKey, valueKeysOf(total.categories)))
    const categories: Record<string, string> = {}
    for (const [setKey, valueKey] of Object.entries(total.categories)) {
      const set = setNames.get(setKey)
      categories[set?.name ?? setKey] =
        set?.values.find((value) => value.key === valueKey)?.name ?? valueKey
    }
    total.values.forEach((ost, index) => {
      const slot = condition.quantities[index]
      if (ost === null || !slot) return
      const found = oursOf(slot.measure, condition, cell?.sums ?? {})
      // No markup in the cell: ours is zero for every decoded measure.
      const ours = found.value ?? (!cell && !slot.measure.startsWith('unknown:') ? 0 : null)
      let status: TakeoffReconcileStatus
      let reason = found.reason
      let diffPercent: number | null = null
      if (ours === null) {
        status = ost === 0 && !slot.measure.startsWith('unknown:') ? 'ok' : 'not-comparable'
        if (status === 'ok') reason = 'Both zero.'
      } else {
        const scale = Math.max(Math.abs(ost), Math.abs(ours))
        const off = Math.abs(ours - ost)
        status = off <= tolerance * scale || off < 1e-6 ? 'ok' : 'flag'
        diffPercent = ost === 0 ? null : ((ours - ost) / Math.abs(ost)) * 100
        reason =
          status === 'flag'
            ? cell
              ? `Differs by more than ${tolerance * 100}%.`
              : 'OST states a total but the import has no takeoff here.'
            : undefined
      }
      rows.push({
        conditionKey: condition.key,
        conditionName: condition.name,
        pageKey: total.pageKey,
        pageName: pages.get(total.pageKey)?.name ?? total.pageKey,
        categories,
        slot: (index + 1) as 1 | 2 | 3,
        measure: slot.measure,
        ost,
        ours,
        diffPercent,
        status,
        ...(reason ? { reason } : {}),
        ...(found.relation ? { relation: found.relation } : {}),
        documentKey: cell?.documentKey ?? ids.pages.get(total.pageKey)?.documentKey ?? null,
        markupIds: cell?.markupIds ?? [],
      })
    })
  }
  const ok = rows.filter((row) => row.status === 'ok').length
  const flagged = rows.filter((row) => row.status === 'flag').length
  return {
    rows,
    ok,
    flagged,
    notComparable: rows.length - ok - flagged,
    okShare: ok + flagged ? ok / (ok + flagged) : 1,
  }
}
