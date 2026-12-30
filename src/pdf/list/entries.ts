/**
 * The Markups List's entries (PDF-3 plan): one per markup of the document, every kind, with each
 * column's text, the real quantities a total sums and the format they are written in, and the
 * list's filter. Values are computed here, never saved (brief decision 2): every measurement goes
 * through `measureValue`. A count whose items hold their own values is one row summing its pieces
 * (`MarkupsListEntry.pieces`), so its total agrees with the Summary's.
 */
import { isFieldNames } from '../model/field'
import { isViewingField, LEVELS_FIELD_ID } from '../../project-records/fixed-fields'
import { labelOneLine } from '../measure/label'
import type { PdfTakeoffZoneRef } from '../model/takeoff'
import { LABEL_KEYS, labelHasRef } from '../model/label-text'
import type { RealQuantities } from '../measure/quantities'
import { isTakeoffMarkup, zonePartQuantities } from '../takeoff/zone-split'
import type { PdfMeasureFormat } from '../model/calibration'
import { countItemPieceOf, countItemPieceShare } from '../model/count-geometry'
import {
  isBuiltInFieldId,
  type PdfFieldPart,
  type PdfFieldValue,
  REPEAT_FIELD_ID,
} from '../model/field'
import {
  fieldSplit,
  fieldValue,
  fieldValuesOfPart,
  fieldResolvedText,
  type PdfFieldSplitPart,
} from '../takeoff/field-values'
import { fieldOf } from '../takeoff/field-list'
import { copiesOf, partCountFactor, repeatText } from '../takeoff/repeat'
import { typeQuantityFields } from '../measure/chain'
import type { PdfDocument } from '../model/document'
import { type PdfMarkup, type PdfMeasurementMarkup } from '../model/markup'
import { countFootprintOf, formatCountFootprint } from '../measure/count-footprint'
import type {
  PdfCustomColumn,
  PdfMarkupsListColumnId,
  PdfMarkupsListFilter,
} from '../model/markups-list'
import { bandSpecOf, isDimensionMeasurementKind } from '../measure/chain'
import { dimensionStaleMessage } from '../measure/dimension-text'
import { formatMeasureLength, formatMeasureQuantity, NOT_CALIBRATED } from '../measure/format'
import { quantityApplies, withWaste } from '../measure/quantities'
import {
  fallbackMeasureFormat,
  isMeasurementMarkup,
  type PdfMeasureValue,
  wholeMeasureValue,
  writtenFormula,
} from '../measure/scale'
import {
  COLUMN_QUANTITY,
  fieldColumnIdOf,
  type MarkupsListQuantityColumn,
  type MarkupsListWasteColumn,
  WASTE_COLUMNS,
} from './columns'
import {
  columnFieldIds,
  type CustomColumnCell,
  type CustomFormulaContext,
  customColumnCells,
  customFormulaError,
  customFormulaErrors,
  evaluateCustomFormula,
  formatCustomNumber,
  formulaFieldsOf,
  formulaNameKey,
  sharedFormulaQuantities,
} from './custom-columns'
import { compareNatural } from '../../units/collation'

/** One markup as the list sees it. */
export interface MarkupsListEntry {
  markup: PdfMarkup
  /** The document the markup is in (the set-wide list mixes documents). */
  document: PdfDocument
  /**
   * The row's id: the markup's id, or in the set-wide list the member's document id and the
   * markup's id (`setListRowId`), as markup ids are unique within a document only.
   */
  rowId: string
  /** The member's place in set reading order (set-wide list); 0 in one document's list. */
  memberIndex: number
  /** The member's name (the set-wide list's File column); '' in one document's list. */
  file: string
  /** Position in `records.markups`: ties of the creation order. */
  index: number
  /** The page's position in the document (sorting and grouping by page). */
  pageIndex: number
  /** The measurement's value; `null` for the other kinds. */
  value: PdfMeasureValue | null
  /** Each column's text as the list shows it ('' for none). */
  text: Readonly<Record<PdfMarkupsListColumnId, string>>
  /** Each custom column's cell, by column id. */
  custom: Readonly<Record<string, CustomColumnCell>>
  /** The markup's custom values by the list's custom column ids (the cell editors start from them). */
  customValues: Readonly<Record<string, string | number>>
  /** Real quantities (mm, mm², mm³, items) of the quantity columns the markup has a value in. */
  quantities: Partial<Record<MarkupsListQuantityColumn, number>>
  /** The format its values are written in (its scale's); `null` without one. */
  format: PdfMeasureFormat | null
  /** The measurement type's id; `null` for the other kinds. */
  typeId: string | null
  /** The markup's layer is hidden: listed, grayed (Bluebeam). */
  hidden: boolean
  /**
   * The parts of a markup the list's fields (`markupsListPartsFieldIds`) split it into, two or
   * more, in the split's order; its row expands into them. Absent: one part.
   */
  parts?: readonly MarkupsListPart[]
  /** Lowercased text the search matches: every column, the markup's text and its comments. */
  haystack: string
  /**
   * How its Repeat counts it (with Levels copies): the Factor column, and subtotals and totals take
   * `counted`. Absent: once.
   */
  repeat?: ListRepeat
  /**
   * A count whose items hold their own values: one entry per piece, in `countItemPieces`' order,
   * each as a markup of its own. The row stays one and sums them; a sum that takes objects reads
   * the piece's entry (`entryOfObject`). Absent: an ordinary markup.
   */
  pieces?: readonly MarkupsListEntry[]
}

/** The entry that reads `markup` under its record's `entry`: its piece's, else the record's. */
export function entryOfObject(
  entry: MarkupsListEntry | undefined,
  markup: PdfMarkup,
): MarkupsListEntry | undefined {
  const piece = countItemPieceOf(markup)
  if (!piece) return entry
  return (
    entry?.pieces?.find((held) => countItemPieceOf(held.markup)?.groupId === piece.groupId) ?? entry
  )
}

/** A row's (or part's) Repeat in the Markups List (in place of `PSC-3`). */
export interface ListRepeat {
  /** "×9", or "×4, ×9" across parts of different factors. */
  text: string
  /** The distinct factors, ascending. */
  factors: readonly number[]
  /** Its factor by share (a custom number or formula value's). */
  factor: number
  /** Its quantity columns multiplied, as totals sum them. */
  counted: Partial<Record<MarkupsListQuantityColumn, number>>
}

/** A factor as the Factor column writes it: "×9", and "×1" for once. */
export const listFactorText = (factor: number): string => repeatText(factor) || '×1'

/** One piece of a markup by its factor (F18 × F11 copies) and its share of the markup. */
export interface ListFactorPiece {
  factor: number
  share: number
}

/**
 * `quantities` counted by the factors of a markup's pieces (`markupFactorPieces`), as the list
 * shows it; undefined when every piece counts once.
 */
export function listRepeat(
  pieces: readonly ListFactorPiece[],
  quantities: Partial<Record<MarkupsListQuantityColumn, number>>,
): ListRepeat | undefined {
  if (pieces.every((piece) => piece.factor === 1)) return undefined
  const whole = pieces.reduce((sum, piece) => sum + piece.share, 0)
  const factor = pieces.reduce((sum, piece) => sum + piece.factor * piece.share, 0) / (whole || 1)
  const counted: Partial<Record<MarkupsListQuantityColumn, number>> = {}
  for (const [column, value] of Object.entries(quantities) as [
    MarkupsListQuantityColumn,
    number | undefined,
  ][]) {
    if (value === undefined) continue
    const product = value * factor
    // A count with waste stays whole (rounded up as `withWaste` rounds it).
    counted[column] = column === 'count-waste' ? Math.ceil(product - 1e-9) : product
  }
  const factors = [...new Set(pieces.map((piece) => piece.factor))].sort((a, b) => a - b)
  return { text: factors.map(listFactorText).join(', '), factors, factor, counted }
}

/**
 * The factor of each piece of a takeoff markup (F18: its Repeat by the one order, times its Levels
 * copies, F11), with its share: its parts by the zones that set Repeat (`fieldSplit`); within
 * `part`, that part alone. Empty for another markup.
 */
export function markupFactorPieces(
  document: PdfDocument,
  markup: PdfMarkup,
  part?: PdfFieldPart,
): ListFactorPiece[] {
  if (!isTakeoffMarkup(markup)) return []
  const factorAt = (at: PdfFieldPart | undefined) => partCountFactor(document, markup, at)
  if (part) return [{ factor: factorAt(part), share: 1 }]
  return fieldSplit(document, markup, [REPEAT_FIELD_ID]).map((piece) => ({
    factor: factorAt(piece.part),
    share: piece.share,
  }))
}

/**
 * A row's quantities on several levels (PLV21): the sum over its levels, as the Summary and the workbook
 * read it, since what a markup measures whole is its levels' average (`withLevelSizes`). Repeat stays
 * the Factor's. `listRepeat` is worked out on the quantities before this, so totals do not move.
 */
export function quantitiesOverLevels(
  document: PdfDocument,
  markup: PdfMarkup,
  quantities: Partial<Record<MarkupsListQuantityColumn, number>>,
  part?: PdfFieldPart,
): Partial<Record<MarkupsListQuantityColumn, number>> {
  if (!isTakeoffMarkup(markup)) return quantities
  const levels = copiesOf(document, markup, LEVELS_FIELD_ID, part).length
  if (levels < 2) return quantities
  const out: Partial<Record<MarkupsListQuantityColumn, number>> = {}
  for (const [column, value] of Object.entries(quantities) as [
    MarkupsListQuantityColumn,
    number | undefined,
  ][])
    if (value !== undefined) out[column] = value * levels
  return out
}

/** A row's quantities with their Repeat: what `summedListRepeat` adds up. */
type ListAmounts = Pick<MarkupsListEntry, 'quantities' | 'repeat'>

/**
 * The Repeat of a row that sums `members` (a count's pieces, or a part's pieces of them), each
 * counted by its own factor: its columns the sum of what they count. With `wastePercent` the
 * with-waste columns are worked out on that sum, as the Summary rounds a count once. Undefined when
 * every member counts once.
 */
export function summedListRepeat(
  members: readonly ListAmounts[],
  shares: readonly number[],
  wastePercent?: number,
): ListRepeat | undefined {
  if (!members.some((member) => member.repeat)) return undefined
  const counted: Partial<Record<MarkupsListQuantityColumn, number>> = {}
  for (const member of members)
    for (const [column, value] of Object.entries(member.quantities) as [
      MarkupsListQuantityColumn,
      number | undefined,
    ][]) {
      if (value === undefined || column in WASTE_COLUMNS) continue
      counted[column] = (counted[column] ?? 0) + (member.repeat?.counted[column] ?? value)
    }
  if (wastePercent !== undefined)
    for (const [column, from] of Object.entries(WASTE_COLUMNS) as [
      MarkupsListWasteColumn,
      MarkupsListQuantityColumn,
    ][]) {
      const number = counted[from]
      if (number !== undefined) counted[column] = withWaste(number, from === 'count', wastePercent)
    }
  const factors = [...new Set(members.flatMap((member) => member.repeat?.factors ?? [1]))].sort(
    (a, b) => a - b,
  )
  const whole = shares.reduce((sum, share) => sum + share, 0)
  const factor =
    members.reduce((sum, member, at) => sum + (member.repeat?.factor ?? 1) * shares[at], 0) /
    (whole || 1)
  return { text: factors.map(listFactorText).join(', '), factors, factor, counted }
}

/**
 * Whether anything in the document sets Repeat (F18), so the list shows its Factor column: a
 * choice that brings it, a zone, an object or a count item that holds it, or a condition's or a
 * family's default. Repeat's own default (×1) does not count.
 */
export function documentRepeats(document: Pick<PdfDocument, 'records'>): boolean {
  const { records } = document
  const holds = (values: Readonly<Record<string, unknown>> | undefined) =>
    values !== undefined && Object.hasOwn(values, REPEAT_FIELD_ID)
  if (records.fields?.some((field) => field.choices?.some((choice) => holds(choice.brings))))
    return true
  if (records.measurementTypes.some((type) => holds(type.fieldDefaults))) return true
  if (records.takeoffFolders.some((folder) => holds(folder.family?.fieldDefaults))) return true
  return records.markups.some((markup) => {
    if (markup.kind === 'zone') return holds(markup.zoneFields)
    if (!('fields' in markup)) return false
    if (holds(markup.fields)) return true
    return markup.kind === 'measure-count'
      ? (markup.geometry.itemGroups ?? []).some((group) => holds(group.fields))
      : false
  })
}

/** One field part of a markup in the list: its values, quantities and custom cells. */
export interface MarkupsListPart {
  /** Its place in the split. */
  index: number
  /** The fields the markup is split by (`markupsListPartsFieldIds`). */
  fieldIds: readonly string[]
  /** Where the part lies (its zones); absent on a part summed over a count's pieces. */
  part?: PdfFieldPart
  /** Its value of each of `fieldIds` as written ("Podium", "6 m"); '' for (No value). */
  texts: Readonly<Record<string, string>>
  /** Its label: its values joined " · " ("Podium · 6 m"); `null`: no value at all. */
  name: string | null
  /** Its share of the markup's quantity. */
  share: number
  /** Real quantities of its quantity columns, as the entry's (`null` real: none). */
  quantities: Partial<Record<MarkupsListQuantityColumn, number>>
  /** Each custom column's cell for the part, by column id. */
  custom: Readonly<Record<string, CustomColumnCell>>
  /** Its Repeat (F18); absent: once. */
  repeat?: ListRepeat
}

/**
 * The fields the Markups List splits markups into parts by: those of its shown field columns
 * (`fieldColumnKey`), then those its custom columns' formulas and rules read (`columnFieldIds`), in
 * that order; empty: no parts.
 */
export function markupsListPartsFieldIds(document: PdfDocument): string[] {
  const { markupsList } = document.records
  const fields = formulaFieldsOf(document.records)
  const ids = new Set<string>()
  for (const column of markupsList.columns) {
    const id = fieldColumnIdOf(column.id)
    if (id !== null && fields.some((field) => field.id === id)) ids.add(id)
  }
  for (const column of markupsList.customColumns)
    for (const id of columnFieldIds(column, markupsList.customColumns, fields)) ids.add(id)
  return [...ids]
}

/**
 * A piece of a markup the list reads apart (a field part, F6): its own real quantities (`null`:
 * the whole markup's at its share), its share and where it lies. The Summary's portions pass as one
 * (`ZonePortion`); without `part` its fields are read for the whole markup.
 */
export interface ListPortion {
  real: RealQuantities | null
  share: number
  part?: PdfFieldPart
}

/**
 * The value of field `fieldId` for a whole takeoff markup, as formulas read it (F5): `null` when
 * its parts (by the zones that set the field, F6) differ, as only its parts know then.
 */
function wholeFieldValue(
  document: PdfDocument,
  markup: PdfMarkup,
  fieldId: string,
): PdfFieldValue | null {
  if (!isTakeoffMarkup(markup)) return null
  const parts = fieldSplit(document, markup, [fieldId])
  const values = new Set(parts.map((part) => JSON.stringify(part.values[fieldId]?.value ?? null)))
  if (values.size > 1) return null
  const resolved = fieldValue(document, markup, fieldId)
  return resolved.notUsed ? null : resolved.value
}

/**
 * The values of field `fieldId` a takeoff markup holds across its parts (F5, F6), as the list and
 * its zone filter name them: a choice's name ("Podium"), several choices each, another value as
 * written ("6 m"); each once, in part order. Empty: no value, or not a takeoff markup.
 */
export function markupFieldTexts(
  document: PdfDocument,
  markup: PdfMarkup,
  fieldId: string,
): string[] {
  if (!isTakeoffMarkup(markup)) return []
  const texts = fieldSplit(document, markup, [fieldId]).flatMap((part) => {
    const resolved = part.values[fieldId]
    if (!resolved || resolved.notUsed || resolved.value === null) return []
    const { value } = resolved
    if (isFieldNames(value)) return value
    return [
      typeof value === 'string' ? value : fieldResolvedText(document, markup, fieldId, resolved),
    ]
  })
  return [...new Set(texts)]
}

/**
 * What formulas read of a markup (`portion` absent) or of one portion of it: its quantities (the
 * portion's own, or the whole markup's at its share when it has none), its share and its field
 * values by the one order (the portion's part's, else the whole markup's).
 */
export function formulaContext(
  document: PdfDocument,
  markup: PdfMarkup,
  value: PdfMeasureValue | null,
  values: Readonly<Record<string, string | number>>,
  portion?: ListPortion,
): CustomFormulaContext {
  const share = portion?.share ?? 1
  const quantities = !value
    ? {}
    : !portion
      ? formulaQuantities(value)
      : portion.real
        ? formulaQuantities({ ...value, quantities: portion.real })
        : sharedFormulaQuantities(formulaQuantities(value), share)
  // The Summary's portions carry their part too (`ZonePortion.part`, `splitObjectByField`).
  const part = portion?.part
  return {
    quantities,
    format: value?.format ?? null,
    values,
    // A count's piece has its part of a number typed on the count, as a zone part has.
    share: share * countItemPieceShare(markup),
    fields: formulaFieldsOf(document.records),
    fieldIn: (fieldId) => {
      if (!isTakeoffMarkup(markup)) return null
      if (!part) return wholeFieldValue(document, markup, fieldId)
      const resolved = fieldValue(document, markup, fieldId, part)
      return resolved.notUsed ? null : resolved.value
    },
  }
}

const pad = (value: number) => String(value).padStart(2, '0')

/** A time as the list and its CSV write it: local `YYYY-MM-DD HH:mm`, sortable as text. */
export function formatListTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** An area's or perimeter's Outer, Inner and Total loop lengths as written (A6); '' otherwise. */
function loopLengthTexts(
  value: PdfMeasureValue,
): Record<'outer-length' | 'inner-length' | 'total-length', string> {
  const loops = value.quantities?.loopLengths
  const format = value.format
  if (!loops || !format) return { 'outer-length': '', 'inner-length': '', 'total-length': '' }
  return {
    'outer-length': formatMeasureLength(loops.outerMm, format),
    'inner-length': formatMeasureLength(loops.innerMm, format),
    'total-length': formatMeasureLength(loops.totalMm, format),
  }
}

/**
 * A count's Mark and Size cells: its points' marks in point order, and its condition's footprint in
 * the count's format; Rotation is its points' own (their rows).
 */
function countColumns(
  markup: PdfMeasurementMarkup,
  value: PdfMeasureValue,
): Record<'mark' | 'size' | 'rotation', string> {
  if (markup.kind !== 'measure-count') return { mark: '', size: '', rotation: '' }
  const footprint = countFootprintOf(value.settings.type)
  return {
    mark: (markup.geometry.marks ?? []).filter(Boolean).join(', '),
    size: footprint && value.format ? formatCountFootprint(footprint, value.format) : '',
    rotation: '',
  }
}

/** A count's row where its items differ. */
export const LIST_VARIES = 'Varies'

/** The fields with columns of their own (Height and Waste, once fixed inputs), by name key. */
const OWN_COLUMN_FIELDS: ReadonlySet<string> = new Set(['Height', 'Waste'].map(formulaNameKey))

/**
 * One field value in force in the Inputs column: the number, length and yes/no fields and the
 * choice fields that do not split rows (former choice inputs), in list order; measures, Repeat (the
 * Factor column), Height and Waste (their own columns) and the choice fields that split rows (their
 * field columns) aside.
 */
function listInputCells(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
): { name: string; text: string }[] {
  if (!isTakeoffMarkup(markup)) return []
  return Object.values(fieldValuesOfPart(document, markup))
    .flatMap((resolved) => {
      if (resolved.value === null || resolved.notUsed || isBuiltInFieldId(resolved.fieldId))
        return []
      const field = fieldOf(document, resolved.fieldId)
      if (!field || OWN_COLUMN_FIELDS.has(formulaNameKey(field.name))) return []
      // TP6: they say where a solid draws, and are a column only if someone asks for one.
      if (isViewingField(field)) return []
      if (field.kind === 'choice' && field.splitRows) return []
      // OP12: a Rows field shows here through its totals, as columns.
      if (field.kind === 'rows') return []
      const text = fieldResolvedText(document, markup, field.id, resolved)
      return [{ order: field.order, name: field.name, text }]
    })
    .sort((a, b) => a.order - b.order)
    .map(({ name, text }) => ({ name, text }))
}

const inputCellsText = (cells: readonly { name: string; text: string }[]): string =>
  cells.map(({ name, text }) => `${name}: ${text}`).join(' · ')

/**
 * The Height and Inputs cells of a measurement in force; a count whose items hold their own values
 * reads them from its `pieces`, with Varies where they differ.
 */
export function measurementValueColumns(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  value: PdfMeasureValue,
  pieces: readonly MarkupsListEntry[] | undefined,
): Record<'height' | 'inputs', string> {
  if (pieces) {
    const cells = pieces.flatMap((piece) =>
      isMeasurementMarkup(piece.markup) && piece.value
        ? [listInputCells(document, piece.markup)]
        : [],
    )
    const heights = new Set(pieces.map((piece) => piece.text.height))
    return {
      height: heights.size > 1 ? LIST_VARIES : pieces[0].text.height,
      inputs: inputCellsText(
        (cells[0] ?? []).map(({ name, text }) => ({
          name,
          text: cells.every((held) => held.find((cell) => cell.name === name)?.text === text)
            ? text
            : LIST_VARIES,
        })),
      ),
    }
  }
  const heightMm = value.settings.quantities.heightMm
  return {
    height:
      heightMm !== undefined && typeQuantityFields(value.settings.type).includes('heightMm')
        ? formatMeasureLength(heightMm, value.format ?? fallbackMeasureFormat(document))
        : '',
    inputs: inputCellsText(listInputCells(document, markup)),
  }
}

export function measurementColumns(
  markup: PdfMeasurementMarkup,
  value: PdfMeasureValue,
): Pick<
  Record<PdfMarkupsListColumnId, string>,
  | 'label'
  | 'type'
  | 'scale'
  | 'length'
  | 'area'
  | 'volume'
  | 'wall-area'
  | 'outer-length'
  | 'inner-length'
  | 'total-length'
  | 'footprint-area'
  | 'count-perimeter'
  | 'contact-area'
  | 'count'
  | 'mark'
  | 'size'
  | 'rotation'
  | 'slope'
  | 'waste'
  | 'formulas'
  | MarkupsListWasteColumn
  | 'warning'
> {
  const { text, paper, quantities } = value
  const uncalibrated = quantities === null
  // The label as shown (its lines on one line, none for an empty label); a dimension's without its
  // value with the measured value (DE11), and the stale guard's warning (DE12). The cell's editor
  // starts from the saved text (`labelListField`).
  const dimension = value.dimensionText
  const stale = dimension?.stale ? [dimensionStaleMessage(dimension.stale)] : []
  return {
    label: dimension?.replaced ? dimension.flagged : labelOneLine(text.lines),
    type: value.settings.type.name,
    scale: value.scaled ? text.scale : '',
    length: text.length ?? (uncalibrated && paper.lengthMm !== undefined ? NOT_CALIBRATED : ''),
    area: text.area ?? (uncalibrated && paper.areaMm2 !== undefined ? NOT_CALIBRATED : ''),
    volume: text.volume ?? '',
    'wall-area': text.wallArea ?? '',
    ...loopLengthTexts(value),
    'footprint-area': text.footprintArea ?? '',
    'count-perimeter': text.footprintPerimeter ?? '',
    'contact-area': text.contactArea ?? '',
    count: text.count ?? '',
    ...countColumns(markup, value),
    slope: text.slope ?? '',
    waste: text.waste ?? '',
    formulas: formulaTexts(value),
    ...wasteTexts(value),
    warning: [...value.issues.map((issue) => issue.message), ...stale].join('; '),
  }
}

/**
 * The formula fields a condition adds on one object, as written; the presets have columns
 * (`RealQuantities.formulaQuantities` names only what it adds).
 */
function formulaTexts(value: PdfMeasureValue): string {
  const added = value.quantities?.formulaQuantities ?? {}
  return Object.entries(added)
    .flatMap(([name, quantity]) => {
      const number = value.quantities?.formulas?.[name]
      if (number === undefined) return []
      return [`${name} ${writtenFormula(number, quantity, value.format)}`]
    })
    .join('; ')
}

/**
 * What a formula reads of a measurement: its neat quantities, and the settings formwork needs
 * (Height, Thickness of a band or an area, Deduct, Waste %) where they apply.
 */
function formulaQuantities(value: PdfMeasureValue): CustomFormulaContext['quantities'] {
  const q = value.quantities
  const settings = value.settings.quantities
  const applies = (key: Parameters<typeof quantityApplies>[0]) => quantityApplies(key, value.kind)
  return {
    length: q?.lengthMm,
    area: q?.areaMm2,
    volume: q?.volumeMm3,
    'wall area': q?.wallAreaMm2,
    count: q?.count,
    angle: q?.angleRad,
    perimeter: q?.perimeterMm ?? q?.footprintPerimeterMm,
    'plan area': q?.planAreaMm2,
    'contact area': q?.contactAreaMm2,
    'footprint area': q?.footprintAreaMm2,
    height: applies('heightMm') ? settings.heightMm : undefined,
    depth: applies('depthMm') ? settings.depthMm : undefined,
    // A band's, else what the Thickness field holds (PO13); `depth` is its old name.
    thickness:
      bandSpecOf(value.settings.type)?.thicknessMm ??
      (applies('depthMm') ? settings.depthMm : undefined),
    deduct: applies('deductMm') ? settings.deductMm : undefined,
    waste: wastePercentOf(value),
  }
}

/**
 * A number or formula custom column's value for a portion of `entry`'s markup (a zone part): a
 * formula is evaluated with the portion's own quantities (the whole markup's at the portion's share
 * when it has none), its share and its zones; a typed number is scaled by the share unless it is
 * the same in every zone (`split` `whole`, a rate), also where a formula names it.
 */
export function customPortionNumber(
  entry: MarkupsListEntry,
  column: PdfCustomColumn,
  columns: readonly PdfCustomColumn[],
  portion: ListPortion,
): number | undefined {
  if (column.kind === 'number') {
    const value = entry.customValues[column.id]
    if (typeof value !== 'number') return undefined
    if (column.split === 'whole') return value
    return value * portion.share * countItemPieceShare(entry.markup)
  }
  if (column.kind !== 'formula') return undefined
  const fields = formulaFieldsOf(entry.document.records)
  if (customFormulaError(column, columns, fields)) return undefined
  const value = evaluateCustomFormula(
    column,
    columns,
    formulaContext(entry.document, entry.markup, entry.value, entry.customValues, portion),
  )
  return value ?? undefined
}

/** A measurement's Waste % where it applies, else 0. */
const wastePercentOf = (value: PdfMeasureValue): number =>
  quantityApplies('wastePercent', value.kind) ? (value.settings.quantities.wastePercent ?? 0) : 0

/** The neat numbers the with-waste columns add waste to, by neat column. */
function neatNumbers(value: PdfMeasureValue): Partial<Record<MarkupsListQuantityColumn, number>> {
  const q = value.quantities
  const out: Partial<Record<MarkupsListQuantityColumn, number>> = {}
  if (q && value.format) {
    if (q.lengthMm !== undefined) out.length = q.lengthMm
    if (q.areaMm2 !== undefined) out.area = q.areaMm2
    if (q.volumeMm3 !== undefined) out.volume = q.volumeMm3
    if (q.wallAreaMm2 !== undefined) out['wall-area'] = q.wallAreaMm2
  }
  if (q?.count !== undefined) out.count = q.count
  return out
}

/** The with-waste numbers of a measurement: each neat value × (1 + waste %). */
export function wasteNumbers(
  value: PdfMeasureValue,
): Partial<Record<MarkupsListWasteColumn, number>> {
  const neat = neatNumbers(value)
  const waste = wastePercentOf(value)
  const out: Partial<Record<MarkupsListWasteColumn, number>> = {}
  for (const [column, from] of Object.entries(WASTE_COLUMNS) as [
    MarkupsListWasteColumn,
    MarkupsListQuantityColumn,
  ][]) {
    const number = neat[from]
    if (number !== undefined) out[column] = withWaste(number, from === 'count', waste)
  }
  return out
}

/** The with-waste cells of a measurement, as its neat cells are written. */
function wasteTexts(value: PdfMeasureValue): Record<MarkupsListWasteColumn, string> {
  const numbers = wasteNumbers(value)
  const out = {} as Record<MarkupsListWasteColumn, string>
  for (const column of Object.keys(WASTE_COLUMNS) as MarkupsListWasteColumn[]) {
    const number = numbers[column]
    out[column] =
      number === undefined
        ? ''
        : column === 'count-waste'
          ? String(number)
          : value.format
            ? formatMeasureQuantity(number, COLUMN_QUANTITY[column], value.format)
            : ''
  }
  return out
}

export const EMPTY_MEASUREMENT_COLUMNS = Object.freeze({
  label: '',
  type: '',
  scale: '',
  length: '',
  area: '',
  volume: '',
  'wall-area': '',
  'outer-length': '',
  'inner-length': '',
  'total-length': '',
  'footprint-area': '',
  'count-perimeter': '',
  'contact-area': '',
  count: '',
  mark: '',
  size: '',
  rotation: '',
  height: '',
  inputs: '',
  slope: '',
  waste: '',
  formulas: '',
  'length-waste': '',
  'area-waste': '',
  'volume-waste': '',
  'wall-area-waste': '',
  'count-waste': '',
  warning: '',
})

/**
 * The whole row's cell of a rule column whose parts have bands: their labels once each in band
 * order ("A · up to 10′, B · 10′ to 14′"), sorted by the first; `undefined` when no part has a
 * band.
 */
export function partsRuleCell(
  column: PdfCustomColumn,
  parts: readonly Pick<MarkupsListPart, 'custom'>[],
): CustomColumnCell | undefined {
  const cells = parts
    .map((part) => part.custom[column.id])
    .filter((cell): cell is CustomColumnCell => !!cell?.text)
    .sort((a, b) => Number(a.sort) - Number(b.sort))
  if (!cells.length) return undefined
  const labels = [...new Set(cells.map((cell) => cell.text))]
  return { text: labels.join(', '), sort: cells[0].sort }
}

/**
 * A custom column's cell for a portion of `entry`'s markup (a zone part): the label of a rule
 * column's band, a choice's or text's value, a number's or formula's value, as the list's part rows
 * show it.
 */
export function customPortionCell(
  entry: MarkupsListEntry,
  column: PdfCustomColumn,
  columns: readonly PdfCustomColumn[],
  portion: ListPortion,
): CustomColumnCell | undefined {
  const errors = customFormulaErrors(columns, formulaFieldsOf(entry.document.records))
  return customColumnCells(
    columns,
    formulaContext(entry.document, entry.markup, entry.value, entry.customValues, portion),
    errors,
    [column],
  )[column.id]
}

/**
 * The cell `column` (a draft of one of the document's custom columns) gives the whole markup
 * `markupId`, as the column setup previews a formula; `null` when the markup is not listed.
 */
export function markupCustomCellPreview(
  document: PdfDocument,
  markupId: string,
  column: PdfCustomColumn,
): CustomColumnCell | null {
  const markup = document.records.markups.find((candidate) => candidate.id === markupId)
  if (!markup || markup.kind === 'zone') return null
  const value = isMeasurementMarkup(markup) ? wholeMeasureValue(document, markup) : null
  const listed = document.records.markupsList.customColumns
  const columns = listed.some((other) => other.id === column.id)
    ? listed.map((other) => (other.id === column.id ? column : other))
    : [...listed, column]
  const errors = customFormulaErrors(columns, formulaFieldsOf(document.records))
  return (
    customColumnCells(
      columns,
      formulaContext(document, markup, value, markup.customValues ?? {}),
      errors,
      [column],
    )[column.id] ?? null
  )
}

/**
 * The parts of a takeoff markup split by `fieldIds` when there are two or more, each with its
 * quantities and its custom cells; `undefined` otherwise.
 */
export function markupParts(
  document: PdfDocument,
  markup: PdfMarkup,
  value: PdfMeasureValue,
  values: Readonly<Record<string, string | number>>,
  fieldIds: readonly string[],
  customColumns: readonly PdfCustomColumn[],
  formulaErrors: ReadonlyMap<string, string | null>,
): MarkupsListPart[] | undefined {
  const parts = everyMarkupPart(
    document,
    markup,
    value,
    values,
    fieldIds,
    customColumns,
    formulaErrors,
  )
  return parts && parts.length >= 2 ? parts : undefined
}

/**
 * A count's parts by `fieldIds` over its `pieces`: each piece's parts, those of the same values as
 * one row summing them, when there are two or more. A share is of the whole count; a formula's cell
 * the sum of its pieces' there, a rule's their bands.
 */
export function piecesMarkupParts(
  pieces: readonly MarkupsListEntry[],
  fieldIds: readonly string[],
  customColumns: readonly PdfCustomColumn[],
  formulaErrors: ReadonlyMap<string, string | null>,
): MarkupsListPart[] | undefined {
  const byValues = new Map<string, { part: MarkupsListPart; pieceShare: number }[]>()
  for (const piece of pieces) {
    const { document, markup, value, customValues } = piece
    if (!value) continue
    for (const part of everyMarkupPart(
      document,
      markup,
      value,
      customValues,
      fieldIds,
      customColumns,
      formulaErrors,
    ) ?? []) {
      const key = fieldIds.map((id) => part.texts[id]?.trim().toLowerCase() ?? '').join('\u0000')
      const held = byValues.get(key)
      const entry = { part, pieceShare: countItemPieceShare(markup) }
      if (held) held.push(entry)
      else byValues.set(key, [entry])
    }
  }
  if (byValues.size < 2) return undefined
  const merged = [...byValues.values()].map((members): MarkupsListPart => {
    const parts = members.map((member) => member.part)
    const shares = members.map((member) => member.part.share * member.pieceShare)
    const quantities: Partial<Record<MarkupsListQuantityColumn, number>> = {}
    for (const part of parts)
      for (const [column, value] of Object.entries(part.quantities) as [
        MarkupsListQuantityColumn,
        number,
      ][])
        quantities[column] = (quantities[column] ?? 0) + value
    const repeat = summedListRepeat(parts, shares)
    return {
      ...(repeat ? { repeat } : {}),
      index: 0,
      fieldIds,
      texts: parts[0].texts,
      name: parts[0].name,
      share: shares.reduce((sum, share) => sum + share, 0),
      quantities,
      custom: summedCustomCells(parts[0].custom, parts, customColumns, true),
    }
  })
  merged.sort((a, b) =>
    a.name === null
      ? b.name === null
        ? 0
        : 1
      : b.name === null
        ? -1
        : compareNatural(a.name, b.name),
  )
  return merged.map((part, index) => ({ ...part, index }))
}

/**
 * `own` (a row's custom cells) over `members` it sums: a formula's value is theirs added up, a
 * rule's their bands, and with `typed` a typed number that divides over them too (a whole row's
 * stays as typed). Text is the row's own.
 */
export function summedCustomCells(
  own: Readonly<Record<string, CustomColumnCell>>,
  members: readonly Pick<MarkupsListPart, 'custom'>[],
  columns: readonly PdfCustomColumn[],
  typed = false,
): Record<string, CustomColumnCell> {
  const out = { ...own }
  for (const column of columns) {
    if (column.kind === 'rule') {
      const cell = partsRuleCell(column, members)
      if (cell) out[column.id] = cell
      else delete out[column.id]
      continue
    }
    const summed =
      column.kind === 'formula' || (typed && column.kind === 'number' && column.split !== 'whole')
    if (!summed) continue
    const numbers = members.flatMap((member) => {
      const number = member.custom[column.id]?.number
      return number === undefined ? [] : [number]
    })
    if (!numbers.length) {
      delete out[column.id]
      continue
    }
    const number = numbers.reduce((sum, n) => sum + n, 0)
    out[column.id] = { text: formatCustomNumber(number, column.decimals), sort: number, number }
  }
  return out
}

/** The extensive quantities of `real` (those that divide over parts) taken at `share`. */
function sharedReal(real: RealQuantities, share: number): RealQuantities {
  const out: RealQuantities = { ...real }
  for (const key of [
    'lengthMm',
    'areaMm2',
    'wallAreaMm2',
    'volumeMm3',
    'planAreaMm2',
    'solidAreaMm2',
    'bottomAreaMm2',
    'sideAreaMm2',
    'drawnAreaMm2',
    'drawnPerimeterMm',
    'drawnLengthMm',
    'drawnCount',
    'count',
    'footprintAreaMm2',
    'footprintPerimeterMm',
    'contactAreaMm2',
    'wallDeductAreaMm2',
    'perimeterMm',
  ] as const) {
    const value = out[key]
    if (value !== undefined) out[key] = value * share
  }
  return out
}

/** A split part's values of `fieldIds` as written, and its label (`MarkupsListPart.name`). */
function partTexts(
  document: PdfDocument,
  markup: PdfMarkup,
  fieldIds: readonly string[],
  piece: PdfFieldSplitPart,
): Pick<MarkupsListPart, 'texts' | 'name'> {
  const texts: Record<string, string> = {}
  for (const id of fieldIds) {
    const resolved = piece.values[id]
    texts[id] =
      !resolved || resolved.notUsed || resolved.value === null
        ? ''
        : fieldResolvedText(document, markup, id, resolved)
  }
  const shown = fieldIds.map((id) => texts[id]).filter(Boolean)
  return { texts, name: shown.length ? shown.join(' · ') : null }
}

/** Every part of a takeoff markup split by `fieldIds`, one or more; `undefined` for others. */
function everyMarkupPart(
  document: PdfDocument,
  markup: PdfMarkup,
  value: PdfMeasureValue,
  values: Readonly<Record<string, string | number>>,
  fieldIds: readonly string[],
  customColumns: readonly PdfCustomColumn[],
  formulaErrors: ReadonlyMap<string, string | null>,
): MarkupsListPart[] | undefined {
  if (!isTakeoffMarkup(markup)) return undefined
  return fieldSplit(document, markup, fieldIds).map((piece, index): MarkupsListPart => {
    // F6: a part's own real quantities, measured on its piece of the drawing (its holes, its
    // segments, a count's points rounded per part); the whole markup's at its share only when the
    // piece cannot be measured.
    const real = !value.quantities
      ? null
      : piece.share >= 1 - 1e-9
        ? value.quantities
        : (zonePartQuantities(document, markup, { paper: piece.paper }) ??
          sharedReal(value.quantities, piece.share))
    const portion: ListPortion = {
      real,
      share: piece.share,
      part: piece.part,
    }
    const quantities: Partial<Record<MarkupsListQuantityColumn, number>> = {}
    if (real && value.format) {
      if (real.lengthMm !== undefined) quantities.length = real.lengthMm
      if (real.areaMm2 !== undefined) quantities.area = real.areaMm2
      if (real.volumeMm3 !== undefined) quantities.volume = real.volumeMm3
      if (real.wallAreaMm2 !== undefined) quantities['wall-area'] = real.wallAreaMm2
    }
    if (real?.count !== undefined) quantities.count = real.count
    const repeat = listRepeat(markupFactorPieces(document, markup, piece.part), quantities)
    return {
      ...(repeat ? { repeat } : {}),
      index,
      fieldIds,
      part: piece.part,
      ...partTexts(document, markup, fieldIds, piece),
      share: piece.share,
      quantities: quantitiesOverLevels(document, markup, quantities, piece.part),
      custom: customColumns.length
        ? customColumnCells(
            customColumns,
            formulaContext(document, markup, value, values, portion),
            formulaErrors,
          )
        : {},
    }
  })
}

/**
 * Whether the entry holds, for every field the value filter names, one of its chosen values (the
 * filter's `fieldId` names the field, `name` the value, as `TO-3`'s zone filter).
 */
function inFilterZones(entry: MarkupsListEntry, zones: readonly PdfTakeoffZoneRef[]): boolean {
  const byField = new Map<string, Set<string>>()
  for (const zone of zones) {
    let names = byField.get(zone.fieldId)
    if (!names) byField.set(zone.fieldId, (names = new Set()))
    names.add(zone.name.toLocaleLowerCase())
  }
  for (const [fieldId, names] of byField)
    if (
      !markupFieldTexts(entry.document, entry.markup, fieldId).some((name) =>
        names.has(name.toLocaleLowerCase()),
      )
    )
      return false
  return true
}

/** Whether an entry passes the list's filter (an empty facet list passes every value). */

/**
 * A dimension with an own label that does not show its value (the Overridden text filter).
 */
export const hasOverriddenText = (markup: PdfMarkup): boolean =>
  isMeasurementMarkup(markup) &&
  isDimensionMeasurementKind(markup.kind) &&
  markup.labelText !== undefined &&
  !labelHasRef(markup.labelText, LABEL_KEYS.value)

export function matchesMarkupsListFilter(
  entry: MarkupsListEntry,
  filter: PdfMarkupsListFilter,
): boolean {
  const { markup } = entry
  const facet = (values: readonly string[], value: string | null) =>
    !values.length || (value !== null && values.includes(value))
  if (!facet(filter.kinds, markup.kind)) return false
  if (!facet(filter.subjects, markup.subject)) return false
  if (!facet(filter.typeIds, entry.typeId)) return false
  if (!facet(filter.pageIds, markup.pageId)) return false
  if (!facet(filter.statusIds, markup.statusId)) return false
  if (!facet(filter.layerIds, markup.layerId)) return false
  if (!facet(filter.authors, markup.author)) return false
  if (filter.zones?.length && !inFilterZones(entry, filter.zones)) return false
  if (filter.overriddenText && !hasOverriddenText(markup)) return false
  const words = filter.text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return words.every((word) => entry.haystack.includes(word))
}

/** The facets of the filter, each a list key of `PdfMarkupsListFilter`. */
export const MARKUPS_LIST_FILTER_FACETS = [
  'kinds',
  'subjects',
  'typeIds',
  'pageIds',
  'statusIds',
  'layerIds',
  'authors',
] as const
export type MarkupsListFilterFacet = (typeof MARKUPS_LIST_FILTER_FACETS)[number]

export const MARKUPS_LIST_FACET_NAMES: Readonly<Record<MarkupsListFilterFacet, string>> =
  Object.freeze({
    kinds: 'Kind',
    subjects: 'Subject',
    typeIds: 'Condition',
    pageIds: 'Page',
    statusIds: 'Status',
    layerIds: 'Layer',
    authors: 'Author',
  })

export interface MarkupsListFacetOption {
  value: string
  label: string
}
