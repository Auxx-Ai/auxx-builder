/**
 * The Inspector's Fields section in groups: Choices, Sizes, Numbers, Extras and Viewing as the
 * condition dialog sorts a field (`conditionFieldGroupOf`), then Calculated and Measures. What
 * `leftOutOfList` marks is no row here, grouped or flat (`listedFieldRows`); calculated rows stay,
 * as these are the object's results (F40): a field a formula default reaches is under Calculated,
 * with its value (WE23: no field is calculated by a cost book). A short list stays flat, and so do
 * an object's edges, a list of their own; a count's items are the objects' list. Viewing's rows do
 * not count toward a short list, and they stay a group of their own beside a flat one
 * (`viewingRowGroup`).
 */
import {
  MEASURE_FIELD_IDS,
  measureKeyOfFieldId,
  type PdfFieldResolved,
  type PdfMeasureFieldKey,
} from '../model/field'
import {
  FIXED_INPUT_IDS,
  isViewingField,
  PLACEMENT_NAMES,
  readsLevelValue,
} from '../../project-records/fixed-fields'
import {
  CONDITION_FIELD_GROUP_TITLES,
  type ConditionFieldGroupId,
  conditionFieldGroupOf,
} from '../takeoff/condition-field-rows'
import { FIELD_ROWS_FLAT_AT_MOST, groupFieldRows } from '../../project-records/field-row-groups'
import type { PdfFieldRow, PdfFieldRows } from './field-rows'

export { FIELD_ROWS_FLAT_AT_MOST }

export type PdfFieldRowGroupId = ConditionFieldGroupId | 'calculated' | 'measures'

const TITLES: Readonly<Record<PdfFieldRowGroupId, string>> = {
  ...CONDITION_FIELD_GROUP_TITLES,
  calculated: 'Calculated',
  measures: 'Measures',
}

export interface PdfFieldRowGroupOf {
  id: PdfFieldRowGroupId
  title: string
  /** In F19's order. */
  rows: PdfFieldRow[]
  defaultOpen: boolean
  /** Opens it though it starts closed: Extras or Viewing holding a value on the selection (F44). */
  reveal: boolean
}

/** The rows the Inspector and the Fields card draw: the rows but what `leftOutOfList` marks. */
export const listedFieldRows = (rows: readonly PdfFieldRow[]): PdfFieldRow[] =>
  rows.filter((row) => !row.leftOutOfList)

/** What a measure reads on one object, item or segment, by field id. */
type MeasureRead = Readonly<Record<string, PdfFieldResolved | undefined>>

const measureNumber = (read: MeasureRead, key: PdfMeasureFieldKey): number | null => {
  const held = read[MEASURE_FIELD_IDS[key]]
  return held && !held.notUsed && typeof held.value === 'number' ? held.value : null
}

/** A footprint with a number that the one it is read beside does not give: float noise aside. */
const footprintDiffers = (footprint: number | null, beside: number | null): boolean =>
  footprint !== null &&
  (beside === null ||
    Math.abs(footprint - beside) > 1e-6 * Math.max(1, Math.abs(footprint), Math.abs(beside)))

/** What a Footprint perimeter repeats: a sized count's Section perimeter × Count, an area's Perimeter. */
const perimeterBeside = (read: MeasureRead): number | null => {
  const section = measureNumber(read, 'sectionPerimeter')
  return section === null
    ? measureNumber(read, 'perimeter')
    : section * (measureNumber(read, 'count') ?? 0)
}

/**
 * Whether the list leaves a measure out, over what each object reads (CTF23). Long and Short side
 * never show; Section diameter only with a round object; a Footprint only where one object's differs
 * from what is already listed, so a Void or a sloped area still explains itself. By object, as a row
 * over several reads their total. Formulas, the Summary and the agent read `fieldValue`, not this.
 */
export function measureLeftOutOfList(fieldId: string, reads: readonly MeasureRead[]): boolean {
  switch (measureKeyOfFieldId(fieldId)) {
    case 'longSide':
    case 'shortSide':
      return true
    case 'sectionDiameter':
      return !reads.some((read) => measureNumber(read, 'sectionDiameter') !== null)
    case 'footprintArea':
      return !reads.some((read) =>
        footprintDiffers(measureNumber(read, 'footprintArea'), measureNumber(read, 'solidArea')),
      )
    case 'footprintPerimeter':
      return !reads.some((read) =>
        footprintDiffers(measureNumber(read, 'footprintPerimeter'), perimeterBeside(read)),
      )
    default:
      return false
  }
}

/** PLV17: a Height or Deduct that defaults to its level is still a size a person can type. */
const isLevelSize = ({ field, followed }: PdfFieldRow): boolean =>
  (field.id === FIXED_INPUT_IDS.heightMm || field.id === FIXED_INPUT_IDS.deductMm) &&
  followed?.kind === 'formula' &&
  readsLevelValue(followed.text)

const groupOfRow = (row: PdfFieldRow): PdfFieldRowGroupId =>
  row.group === 'measure'
    ? 'measures'
    : // TP7: first, so an Offset with a formula stays in Viewing.
      isViewingField(row.field)
      ? 'viewing'
      : !isLevelSize(row) && row.calculated
        ? 'calculated'
        : conditionFieldGroupOf(row.field, row.followed)

/** An Extras row holding something: its own value, or anything but 0 from a zone or a choice. */
const holdsValue = (row: PdfFieldRow): boolean =>
  row.own !== 'none' ||
  row.state.mixed ||
  (row.state.value !== null && row.state.value !== undefined && row.state.value !== 0)

/** A Viewing row holding something: At plane and no Offset are what every object reads with none. */
const viewingHoldsValue = (row: PdfFieldRow): boolean =>
  holdsValue(row) &&
  (row.own !== 'none' || row.state.mixed || row.state.value !== PLACEMENT_NAMES.atPlane)

/** Viewing's rows as a group (TP7), or null with none; an object's edges list none. */
export function viewingRowGroup(
  rows: Pick<PdfFieldRows, 'rows' | 'target'>,
): PdfFieldRowGroupOf | null {
  if (rows.target.kind === 'edges') return null
  const list = rows.rows.filter((row) => row.group !== 'measure' && isViewingField(row.field))
  return list.length
    ? {
        id: 'viewing',
        title: TITLES.viewing,
        rows: list,
        defaultOpen: false,
        reveal: list.some(viewingHoldsValue),
      }
    : null
}

/** The groups with rows, in order; null: draw the list flat (the neutral rule, `groupFieldRows`). */
export function fieldRowGroups(
  rows: Pick<PdfFieldRows, 'rows' | 'target'>,
): PdfFieldRowGroupOf[] | null {
  if (rows.target.kind === 'edges') return null
  // What the list leaves out does not count either, so a list it shortens stays flat.
  return groupFieldRows<PdfFieldRow, PdfFieldRowGroupId>(listedFieldRows(rows.rows), {
    groupOf: groupOfRow,
    title: (id) => TITLES[id],
    // TP7: Viewing's rows do not count, so a short list stays as it was (`viewingRowGroup` draws them).
    counts: (row) => row.group === 'measure' || !isViewingField(row.field),
    reveal: (id, list) =>
      id === 'extras'
        ? list.some(holdsValue)
        : id === 'viewing'
          ? list.some(viewingHoldsValue)
          : false,
  })
}
