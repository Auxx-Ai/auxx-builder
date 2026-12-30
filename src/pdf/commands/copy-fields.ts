/**
 * Copying field answers between takeoff items: the sample of an item's answers, the plan of a paste
 * with its skip report, and the one undo step that writes it. Pure and renderer-independent; the
 * surfaces (`PdfFieldPickRows`, Copy and Paste fields, Match properties' Fields group) are built on
 * these.
 *
 * - **Sample** (`copiedFieldsOf`, CA8, CA11): plain JSON saved at copy, so it outlives its source and
 *   crosses to another PDF. It holds every answer the item shows: what it holds, and what it inherits
 *   of its condition, family or a field's default. Not a zone's or a view's value, a formula's result,
 *   what a choice brings, a read-only row, a measure, or a field the drawing reads. A Rows field stands
 *   in its own block (OP32), so it is added from the tables, by the same rule.
 * - **Match** (`matchCopiedField`, CA7, F2): by id, else by `templateLink`, of the same kind; never by
 *   name. A project's field has one id in all its PDFs (`resolveTakeoffSetup`).
 * - **Plan** (`planFieldPaste`, CA11, CA15): `writeFieldValues` refuses a whole write for one bad field,
 *   so the plan asks the writer's own rules first (`fieldOnTargetRefusal`, `fieldHeldValueRefusal`), for
 *   each target apart, and writes only what passes. What does not is reported, never refused whole. A
 *   target already reading the value, by the resolver the Inspector uses, is left alone and stays live.
 * - **Write** (`pasteCopiedFieldsMutation`, CA13): a blank does not erase, as a sample holds no blanks;
 *   a Rows field replaces whole. Nothing to write leaves the document as it was: no undo step.
 *
 * A paste adds nothing to a field: a choice the target's field lacks is a value not allowed (as-built
 * note in the plan). Only objects and count items take part (CA6).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  OFFSET_FIELD_ID,
  PLACEMENT_FIELD_ID,
  COUNTS_AS_FIELD_ID,
  isOffsetField,
  isPlacementField,
  SIDE_SLOPE_FIELD_ID,
  isLevelsField,
} from '../../project-records/fixed-fields'
import type { TakeoffTemplateLink } from '../../takeoff/contract/template'
import {
  fieldRowsOf,
  fieldTargetMarkups,
  fieldValueKey,
  type PdfFieldRow as PdfFieldRowOfTarget,
  type PdfFieldRows,
} from '../inspector/field-rows'
import { fixedFieldOf, type PdfSizeRecords } from '../model/condition-inputs'
import { folderChain, isUsedByFamily } from '../model/condition-family'
import { countItemGroupOf } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import {
  isFieldNames,
  isFieldRowsValue,
  isMeasureFieldId,
  type PdfField,
  type PdfFieldChoice,
  type PdfFieldKind,
  type PdfFieldResolved,
  type PdfFieldRow,
  type PdfFieldValue,
  type PdfFieldValues,
  REPEAT_FIELD_ID,
} from '../model/field'
import { linearOwnRead } from '../model/linear-segments'
import { isDefaultMeasurementType } from '../model/measurement-type'
import type { PdfMarkup } from '../model/markup'
import { categoryKey } from '../model/zone'
import { markupTakesCountsAs } from '../takeoff/counts-as'
import { choiceReachesMarkup, fieldOf } from '../takeoff/field-list'
import { fieldSplit, fieldValue, fieldValueText } from '../takeoff/field-values'
import { markupTakesPlacement } from '../takeoff/placement'
import { pasteFieldRowsMutation } from './field-rows'
import {
  fieldHeldValueRefusal,
  fieldOnTargetRefusal,
  isFieldObject,
  type PdfFieldTarget,
  setFieldValuesMutation,
} from './fields'
import type { MarkupCommandOptions } from './markups'

// ── The sample ──────────────────────────────────────────────────────────────────────────────────

/** A choice's swatch as saved with a sample, for the pick rows (CA8). */
export type PdfCopiedSwatch = Pick<PdfFieldChoice, 'name' | 'color' | 'fillPattern'>

/** One answer of a sample (CA8). Plain JSON. */
export interface PdfCopiedField {
  /** The field in the source's PDF; what ticks and the plan's `ticked` name it by. */
  fieldId: string
  /** The cost book field this is a linked copy of: how another PDF may know it (CA7). */
  templateLink?: TakeoffTemplateLink
  name: string
  kind: PdfFieldKind
  /** The list's group: as `PdfFieldRowGroup`, a Rows field its own (CA16). */
  group: 'choice' | 'value' | 'rows'
  /** The value the item showed: as saved where it holds it, else what it inherited (CA11). */
  value: PdfFieldValue
  /** The value as it read at copy ("12'", "3 rows"). */
  text: string
  /** It multiplies quantities (F11, F18): Levels (`several: 'copies'`) or Repeat; starts unticked (CA14). */
  multiplies?: 'copies' | 'repeat'
  /** `choice`: the swatches of the names it holds. */
  swatches?: PdfCopiedSwatch[]
  /**
   * `rows`: the field's variables, so rows reach a linked copy under other ids by the variable's
   * `templateId`, never by name (F2). Absent otherwise.
   */
  rowVariables?: { id: string; templateId?: string }[]
}

/** The sample of an item's answers: what the clipboard entry and `MP` hold. Plain JSON. */
export interface PdfCopiedFields {
  version: 1
  source: {
    documentId: string
    /** The project of the source's PDF; null: a PDF of none. Decides where it may go (CA7). */
    projectId: string | null
    /** The objects it was taken from; empty for count items. A paste leaves them out. */
    markupIds: string[]
    /** What was copied, as the Fields card's place line reads ("Slab 200 · Deck"). */
    place: string
  }
  entries: PdfCopiedField[]
}

/** A target copying and pasting takes: objects and count items (CA6). */
export type PdfCopyFieldsTarget = Extract<PdfFieldTarget, { kind: 'markups' | 'items' }>

/** Whether `target` takes part: not an edge or a segment (CA6). The surfaces hide the actions then. */
export const isCopyFieldsTarget = (target: PdfFieldTarget): target is PdfCopyFieldsTarget =>
  target.kind === 'markups' || target.kind === 'items'

type FieldDocument = Pick<PdfDocument, 'documentId' | 'records' | 'pages'>

/** What `markup` holds of `fieldId` at `target`'s level. */
function heldOn(markup: PdfMarkup, target: PdfCopyFieldsTarget, fieldId: string, at?: number) {
  if (target.kind === 'markups') return (markup as { fields?: PdfFieldValues }).fields?.[fieldId]
  if (markup.kind !== 'measure-count' || at === undefined) return undefined
  return countItemGroupOf(markup.geometry, at)?.fields?.[fieldId]
}

/** What `target` holds of `fieldId`, one value per object or item; undefined: none held there. */
function heldAcross(
  markups: readonly PdfMarkup[],
  target: PdfCopyFieldsTarget,
  fieldId: string,
): (PdfFieldValue | undefined)[] {
  if (target.kind === 'markups') return markups.map((each) => heldOn(each, target, fieldId))
  return target.pointIndexes.map((at) => heldOn(markups[0], target, fieldId, at))
}

/** The one value all of `target` holds of `fieldId`, or undefined. */
function agreedHeld(
  markups: readonly PdfMarkup[],
  target: PdfCopyFieldsTarget,
  fieldId: string,
): PdfFieldValue | undefined {
  const held = heldAcross(markups, target, fieldId)
  const [first] = held
  if (first === undefined) return undefined
  const key = fieldValueKey(first)
  return held.every((each) => each !== undefined && fieldValueKey(each) === key) ? first : undefined
}

/**
 * Whether `read` is an answer inherited from what describes the item rather than where it lies or what
 * works it out (CA11): its condition, its family or a field's default, and for a count's item, the
 * count. Never a zone's or a view's value, a formula's result, or what a choice brings.
 */
const isInheritedAnswer = (read: PdfFieldResolved, target: PdfCopyFieldsTarget): boolean =>
  read.value !== null &&
  !read.notUsed &&
  !read.error &&
  read.formula === undefined &&
  !read.broughtBy &&
  (read.origin === 'condition' ||
    read.origin === 'family' ||
    read.origin === 'default' ||
    (read.origin === 'hand' && target.kind === 'items'))

const namesOf = (value: PdfFieldValue): string[] =>
  typeof value === 'string' ? [value] : isFieldNames(value) ? value : []

const choiceNamed = (field: PdfField, name: string): PdfFieldChoice | undefined =>
  field.choices?.find((choice) => categoryKey(choice.name) === categoryKey(name))

/** What makes `field` multiply quantities (CA14). */
const multipliesOf = (field: PdfField): PdfCopiedField['multiplies'] =>
  field.id === REPEAT_FIELD_ID ? 'repeat' : isLevelsField(field) ? 'copies' : undefined

/** Why a field starts unticked, for the ⚠'s hover (CA14). */
export const copiedFieldWarning = (
  entry: Pick<PdfCopiedField, 'name' | 'multiplies'>,
): string | null =>
  entry.multiplies === 'repeat'
    ? 'Repeat multiplies this item’s quantities.'
    : entry.multiplies === 'copies'
      ? `Each value of ${entry.name} makes a whole copy of the item, so it multiplies quantities.`
      : null

/** The common fields of an entry for `field`. */
const entryOf = (
  field: PdfField,
  group: PdfCopiedField['group'],
  value: PdfFieldValue,
  text: string,
): PdfCopiedField => {
  const multiplies = multipliesOf(field)
  const swatches = namesOf(value).flatMap((name): PdfCopiedSwatch[] => {
    const choice = group === 'choice' ? choiceNamed(field, name) : undefined
    return choice
      ? [
          {
            name: choice.name,
            ...(choice.color ? { color: choice.color } : {}),
            ...(choice.fillPattern ? { fillPattern: structuredClone(choice.fillPattern) } : {}),
          },
        ]
      : []
  })
  return {
    fieldId: field.id,
    ...(field.templateLink ? { templateLink: { ...field.templateLink } } : {}),
    name: field.name,
    kind: field.kind,
    group,
    value: structuredClone(value),
    text,
    ...(multiplies ? { multiplies } : {}),
    ...(swatches.length ? { swatches } : {}),
    ...(field.kind === 'rows'
      ? {
          rowVariables: (field.variables ?? []).map(({ id, templateId }) => ({
            id,
            ...(templateId ? { templateId } : {}),
          })),
        }
      : {}),
  }
}

/** The answer a row gives a sample (CA11), or undefined: it gives none. */
function copiedRowValue(
  row: PdfFieldRowOfTarget,
  target: PdfCopyFieldsTarget,
  markups: readonly PdfMarkup[],
): PdfFieldValue | undefined {
  if (row.group === 'measure' || row.readOnly || row.field.drawingReads) return undefined
  const reads = row.reads ?? []
  const value =
    agreedHeld(markups, target, row.field.id) ??
    (!row.state.mixed && reads.length && reads.every((read) => isInheritedAnswer(read, target))
      ? row.state.value
      : undefined)
  return value ?? undefined
}

/** The answer a Rows field's table gives a sample (OP32, OP33), or undefined: it gives none. */
function copiedTableValue(
  document: FieldDocument,
  fieldId: string,
  target: PdfCopyFieldsTarget,
  markups: readonly PdfMarkup[],
): PdfFieldValue | undefined {
  const held = agreedHeld(markups, target, fieldId)
  if (held !== undefined && held !== null) return held
  const reads = markups.map((each) => fieldValue(document, each, fieldId))
  const [first] = reads
  return first?.value !== null &&
    first?.value !== undefined &&
    reads.every(
      (read) =>
        isInheritedAnswer(read, target) && sameRowValues(read.value, rowValuesOf(first.value)),
    )
    ? first.value
    : undefined
}

/**
 * The sample of `target`'s answers (CA8, CA11): each value it holds at its level, and each it inherits
 * (`isInheritedAnswer`). Several objects or items give what they all read alike. Null for an edge or a
 * segment (CA6), a target that is not takeoff, or no answers. `projectId` is the app's
 * (`sheetStores.projectIdOf`), which a document does not know.
 */
export function copiedFieldsOf(
  document: FieldDocument,
  target: PdfFieldTarget,
  projectId: string | null = null,
): PdfCopiedFields | null {
  if (!isCopyFieldsTarget(target)) return null
  const rows = fieldRowsOf(document, target)
  if (!rows) return null
  const markups = fieldTargetMarkups(document, target)
  const entries: PdfCopiedField[] = []
  for (const row of rows.rows) {
    const value = copiedRowValue(row, target, markups)
    if (value === undefined || row.group === 'measure') continue
    const text = fieldValueText(document, row.field.id, value, row.shown)
    entries.push(entryOf(row.field, row.group, value, text))
  }
  for (const table of rows.rowsTables ?? []) {
    const fieldId = table.field.id
    const value = copiedTableValue(document, fieldId, target, markups)
    if (value === undefined) continue
    entries.push(entryOf(table.field, 'rows', value, fieldValueText(document, fieldId, value)))
  }
  if (!entries.length) return null
  return {
    version: 1,
    source: {
      documentId: document.documentId,
      projectId,
      markupIds: target.kind === 'markups' ? [...target.ids] : [],
      place: rows.place,
    },
    entries,
  }
}

/**
 * Whether `copiedFieldsOf` would give a sample for what `rows` are the rows of, from the rows in hand:
 * Copy fields' disabled state asks this on every selection, and builds the sample only on a click. The
 * two share the answer of each row and table, so they cannot differ. `rows` are `fieldRowsOf`'s for
 * `document`, blanked or not: a blanked row's values are read from the rows it was blanked from, as a
 * sample reads the document whatever Edit sketch's sketch makes the rows show.
 */
export function rowsGiveCopiedFields(document: FieldDocument, rows: PdfFieldRows): boolean {
  const { target } = rows
  if (!isCopyFieldsTarget(target)) return false
  const shown = rows.unblanked ?? rows
  const markups = fieldTargetMarkups(document, target)
  return (
    shown.rows.some((row) => copiedRowValue(row, target, markups) !== undefined) ||
    (shown.rowsTables ?? []).some(
      (table) => copiedTableValue(document, table.field.id, target, markups) !== undefined,
    )
  )
}

/** Whether `sample` may be pasted in a document (CA7): its own, or another of its project. */
export const copiedFieldsReach = (
  sample: Pick<PdfCopiedFields, 'source'>,
  here: { documentId: string; projectId: string | null },
): boolean =>
  sample.source.documentId === here.documentId ||
  (sample.source.projectId !== null && sample.source.projectId === here.projectId)

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const isHeldValue = (value: unknown): boolean =>
  typeof value === 'string' ||
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value)) ||
  Array.isArray(value)

const isCopiedField = (value: unknown): value is PdfCopiedField => {
  if (!isPlainObject(value)) return false
  return (
    typeof value.fieldId === 'string' &&
    typeof value.name === 'string' &&
    typeof value.kind === 'string' &&
    (value.group === 'choice' || value.group === 'value' || value.group === 'rows') &&
    typeof value.text === 'string' &&
    isHeldValue(value.value) &&
    (value.templateLink === undefined ||
      (isPlainObject(value.templateLink) &&
        typeof value.templateLink.bookId === 'string' &&
        typeof value.templateLink.templateId === 'string'))
  )
}

/** A sample read back from outside (the system clipboard, a store), or null when it is not one. */
export function restoreCopiedFields(value: unknown): PdfCopiedFields | null {
  if (!isPlainObject(value) || value.version !== 1) return null
  const { source, entries } = value
  if (
    !isPlainObject(source) ||
    typeof source.documentId !== 'string' ||
    !(source.projectId === null || typeof source.projectId === 'string') ||
    !Array.isArray(source.markupIds) ||
    !source.markupIds.every((id) => typeof id === 'string') ||
    typeof source.place !== 'string' ||
    !Array.isArray(entries) ||
    !entries.every(isCopiedField)
  )
    return null
  return structuredClone(value as unknown as PdfCopiedFields)
}

// ── Matching in this PDF ────────────────────────────────────────────────────────────────────────

/**
 * The field of `document` that `entry` is (CA7, F2): the same id, else the same `templateLink`, of
 * the same kind. Null when none: a field of this PDF only, or one the name of a PDF's own field keeps
 * out of it (`resolveTakeoffSetup`'s `skipped`). Never by name.
 */
export function matchCopiedField(
  document: Pick<PdfDocument, 'records'>,
  entry: Pick<PdfCopiedField, 'fieldId' | 'templateLink' | 'kind'>,
): PdfField | null {
  const same = fieldOf(document, entry.fieldId)
  if (same && same.kind === entry.kind && !isMeasureFieldId(same.id)) return same
  const link = entry.templateLink
  if (!link) return null
  return (
    (document.records.fields ?? []).find(
      (field) =>
        field.kind === entry.kind &&
        field.templateLink?.bookId === link.bookId &&
        field.templateLink.templateId === link.templateId,
    ) ?? null
  )
}

/**
 * Rows for `field`: as they are in the field they came from, else with each value moved to the linked
 * copy's variable of the same `templateId`. A value of a variable it lacks is lost and the row stays,
 * as OP29 has it for a paste between documents.
 */
function rowsForField(entry: PdfCopiedField, field: PdfField): PdfFieldRow[] {
  const rows = isFieldRowsValue(entry.value) ? entry.value : []
  if (field.id === entry.fieldId) return structuredClone(rows)
  const templateIds = new Map(entry.rowVariables?.map((each) => [each.id, each.templateId]))
  return rows.map((row) => ({
    id: row.id,
    values: Object.fromEntries(
      Object.entries(row.values).flatMap(([id, value]) => {
        if (id === REPEAT_FIELD_ID) return [[id, structuredClone(value)]]
        const templateId = templateIds.get(id)
        const to = templateId && field.variables?.find((each) => each.templateId === templateId)
        return to ? [[to.id, structuredClone(value)]] : []
      }),
    ),
  }))
}

// ── The plan ────────────────────────────────────────────────────────────────────────────────────

/**
 * Why a field is not written on a target (CA15). `no-field`: nothing of that id or link in this PDF;
 * `used-by`: the family; `kind`: the drawing kind or objects against edges; `value`: its family does
 * not allow the value, or the field cannot hold it; `drawing-reads`: F17 on an item, or it varies
 * across the object (VF9); `whole-object`: a value items cannot hold (Rows, Placement, Counts as);
 * `read-only`: F23; `locked`: a Rows field's seam-linked piece (OP36). A locked target itself is
 * counted in `lockedTargets`, not per field.
 */
export type PdfFieldSkipReason =
  | 'no-field'
  | 'used-by'
  | 'kind'
  | 'value'
  | 'drawing-reads'
  | 'whole-object'
  | 'read-only'
  | 'locked'

/** A ticked field skipped on one target or more, one per field and reason. */
export interface PdfFieldPasteSkip {
  /** `PdfCopiedField.fieldId`. */
  fieldId: string
  name: string
  reason: PdfFieldSkipReason
  /** The report's words, without the field: "not used by Columns". */
  text: string
  /** How many of the targets it was skipped on. */
  targets: number
}

/** How one entry of the sample fits the target, ticked or not: what a row of the list shows (CA15). */
export interface PdfFieldPasteEntry {
  fieldId: string
  /** The field written here; null: no match in this PDF (CA7). */
  matchedFieldId: string | null
  /** How many targets would take it. None: the row shows greyed, with `reason`. */
  applies: number
  /** How many of the unlocked targets would not. */
  skipped: number
  /** The first reason's words; null when none is skipped. */
  reason: string | null
}

/** What `planFieldPaste` works out. Plain data; the mutation writes it. */
export interface PdfFieldPastePlan {
  noun: 'object' | 'item'
  /** Plain values to write, one write per object or one for the items. Keys are this PDF's field ids. */
  writes: { target: PdfCopyFieldsTarget; values: Record<string, PdfFieldValue> }[]
  /** Rows to write, one per field. `ids` only where it changes. */
  rowsWrites: { fieldId: string; rows: readonly PdfFieldRow[]; ids: string[] }[]
  /** Every entry of the sample, in its order (CA15's greyed rows). */
  entries: PdfFieldPasteEntry[]
  /** The ticked fields skipped. */
  skips: PdfFieldPasteSkip[]
  /** Targets left whole because locked. */
  lockedTargets: number
  /** Ticked fields written on at least one target. */
  fieldsWritten: number
  /** Ticked fields every target that takes them already reads (CA11): nothing to write, no problem. */
  fieldsAlreadySet: number
  /** Objects or items that change. */
  targetsWritten: number
  /** The objects that change; for count items, the count. */
  writtenMarkupIds: string[]
  /** "4 fields on 3 objects, 3 already set, 2 skipped: not used by Columns". */
  report: string
}

const list = (names: readonly string[]): string => names.join(', ')

/** The family `markup` is told apart by in a report: its family folder, else its condition. */
function familyNameOf(document: Pick<PdfDocument, 'records'>, markup: PdfMarkup): string | null {
  const typeId = 'typeId' in markup ? markup.typeId : undefined
  const type = document.records.measurementTypes.find((each) => each.id === typeId)
  if (!type) return null
  const chain = folderChain(document.records.takeoffFolders, type.folderId)
  return chain.find(isUsedByFamily)?.name ?? type.name
}

/** The report's words for a reason (CA15). */
function reasonText(reason: PdfFieldSkipReason, families: readonly string[]): string {
  switch (reason) {
    case 'no-field':
      return 'no matching field in this PDF'
    case 'used-by':
      return families.length ? `not used by ${list(families)}` : 'not used here'
    case 'kind':
      return 'not for this kind of takeoff'
    case 'value':
      return families.length ? `value not allowed for ${list(families)}` : 'value not allowed'
    case 'drawing-reads':
      return 'the drawing reads it'
    case 'whole-object':
      return 'stays on the whole object'
    case 'read-only':
      return 'read-only'
    case 'locked':
      return 'locked'
  }
}

/**
 * `document` with the fixed fields `entries` name listed, as the writer lists them when something
 * first sets them (VF16, TP1), without touching `document`.
 */
function withFixedFieldsListed<D extends Pick<PdfDocument, 'records'>>(
  document: D,
  entries: readonly PdfCopiedField[],
): D {
  const fixed = [
    [COUNTS_AS_FIELD_ID, 'countsAs'],
    [SIDE_SLOPE_FIELD_ID, 'sideSlope'],
    [PLACEMENT_FIELD_ID, 'placement'],
    [OFFSET_FIELD_ID, 'offset'],
  ] as const
  const named = fixed.filter(([id]) => entries.some((entry) => entry.fieldId === id))
  if (!named.length) return document
  const records = { ...document.records, fields: [...(document.records.fields ?? [])] }
  for (const [, key] of named) fixedFieldOf(records as PdfSizeRecords, key)
  return { ...document, records }
}

/** Why `value` of `field` does not go on `markup`, or null. Asks the writer's rules (CA15). */
function skipOn(
  document: Pick<PdfDocument, 'records'>,
  field: PdfField,
  value: PdfFieldValue,
  markup: PdfMarkup,
  items: boolean,
): PdfFieldSkipReason | null {
  if (field.readOnly || isMeasureFieldId(field.id)) return 'read-only'
  const refusal = fieldOnTargetRefusal(document, field, [markup], 'objects', items)
  if (refusal) return refusal.reason
  // What the rows do not offer (`fieldRowsOf`) and the writer does not ask.
  if (field.id === COUNTS_AS_FIELD_ID) {
    if (items) return 'whole-object'
    if (!markupTakesCountsAs(document, markup)) return 'kind'
  }
  if ((isPlacementField(field) || isOffsetField(field)) && !markupTakesPlacement(document, markup))
    return 'kind'
  // VF9: it varies across this object, so its row reads from the drawing and is not edited.
  if (markup.kind === 'measure-area' && markup.geometry.varyingFieldIds?.includes(field.id))
    return 'drawing-reads'
  // U2, and a paste adds no choice to a field (the plan's as-built notes).
  if (field.kind === 'choice')
    for (const name of namesOf(value)) {
      const choice = choiceNamed(field, name)
      if (!choice || !choiceReachesMarkup(document, markup, choice)) return 'value'
    }
  return fieldHeldValueRefusal(field, value) ? 'value' : null
}

/** A seam-linked item's one table, which a locked piece refuses (OP36, `paintRows`). */
const hasLockedPiece = (document: Pick<PdfDocument, 'records'>, markup: PdfMarkup): boolean =>
  !!markup.seamItemId &&
  document.records.markups.some((other) => other.seamItemId === markup.seamItemId && other.locked)

/** What a Rows value's rows hold; no value reads as no rows. */
const rowValuesOf = (value: unknown): readonly PdfFieldRow[] =>
  isFieldRowsValue(value) ? value : []

/** Whether `rows` give what `value` reads already, whatever their ids. */
const sameRowValues = (value: unknown, rows: readonly PdfFieldRow[]): boolean =>
  JSON.stringify(rowValuesOf(value).map((row) => row.values)) ===
  JSON.stringify(rows.map((row) => row.values))

/**
 * Whether `markup` already reads `value` of `fieldId` (CA11), by the resolver the Inspector uses:
 * at the count's item `at`, else on every part of the object (`parts`, split by zones as its rows
 * are). What it holds at that level also counts, as the resolver may read a value through (VF13).
 */
function readsAlready(
  document: FieldDocument,
  markup: PdfMarkup,
  fieldId: string,
  value: PdfFieldValue,
  at: number | undefined,
  parts: () => readonly { values: Record<string, PdfFieldResolved> }[],
): boolean {
  const key = fieldValueKey(value)
  const held =
    at === undefined
      ? heldOn(markup, { kind: 'markups', ids: [markup.id] }, fieldId)
      : heldOn(markup, { kind: 'items', markupId: markup.id, pointIndexes: [at] }, fieldId, at)
  if (held !== undefined && fieldValueKey(held) === key) return true
  const reads =
    at !== undefined
      ? [fieldValue(document, markup, fieldId, { pointIndex: at })]
      : parts().length > 1
        ? parts().map((part) => part.values[fieldId])
        : [fieldValue(document, linearOwnRead(markup), fieldId)]
  return reads.every((read) => !!read && !read.error && fieldValueKey(read.value) === key)
}

const counted = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`

/** The report of a paste (CA15). */
function reportOf(
  plan: Pick<
    PdfFieldPastePlan,
    'noun' | 'skips' | 'lockedTargets' | 'fieldsWritten' | 'fieldsAlreadySet' | 'targetsWritten'
  >,
  ticked: number,
): string {
  const { noun, skips, lockedTargets, fieldsWritten, fieldsAlreadySet, targetsWritten } = plan
  if (!ticked) return 'No fields ticked.'
  const skippedFields = new Set(skips.map((skip) => skip.fieldId)).size
  const reasons = [...new Set(skips.map((skip) => skip.text))].join('; ')
  const problems = [
    ...(skippedFields ? [`${skippedFields} skipped: ${reasons}`] : []),
    ...(lockedTargets ? [`${counted(lockedTargets, noun)} skipped: locked`] : []),
  ]
  const parts = [...(fieldsAlreadySet ? [`${fieldsAlreadySet} already set`] : []), ...problems]
  if (!fieldsWritten) {
    if (fieldsAlreadySet && !problems.length)
      return `${counted(fieldsAlreadySet, 'field')} already set, nothing to change.`
    return parts.length ? `Nothing pasted, ${parts.join(', ')}` : 'Nothing to paste.'
  }
  return [`${counted(fieldsWritten, 'field')} on ${counted(targetsWritten, noun)}`, ...parts].join(
    ', ',
  )
}

/**
 * What pasting `sample`'s `ticked` fields (`PdfCopiedField.fieldId`) on `target` would do. Reads only;
 * never throws for a field that does not fit. An edge or a segment gives an empty plan (CA6). Objects
 * that hold no values (a plain shape in a marquee, a zone) are left out and not counted; so is the
 * sample's own source. A target already reading a value is not written (CA11), so it stays live.
 */
export function planFieldPaste(
  document: FieldDocument,
  sample: PdfCopiedFields,
  ticked: ReadonlySet<string>,
  target: PdfFieldTarget,
): PdfFieldPastePlan {
  const noun = target.kind === 'items' ? 'item' : 'object'
  const fieldsDocument = withFixedFieldsListed(document, sample.entries)
  const items = target.kind === 'items'
  const markups = !isCopyFieldsTarget(target)
    ? []
    : fieldTargetMarkups(document, target).filter(
        (markup) =>
          isFieldObject(markup) &&
          (!items || markup.kind === 'measure-count') &&
          !(
            !items &&
            sample.source.documentId === document.documentId &&
            sample.source.markupIds.includes(markup.id)
          ),
      )
  const open = markups.filter((markup) => !markup.locked)
  const pointIndexes =
    target.kind === 'items' && open[0]?.kind === 'measure-count'
      ? target.pointIndexes.filter(
          (at) =>
            Number.isInteger(at) &&
            at >= 0 &&
            at < (open[0] as Extract<PdfMarkup, { kind: 'measure-count' }>).geometry.points.length,
        )
      : []
  /** Targets one markup stands for. */
  const weight = items ? pointIndexes.length : 1
  const lockedTargets =
    target.kind === 'items'
      ? (markups.length - open.length) * target.pointIndexes.length
      : markups.length - open.length

  /** By object, or for count items by item: what changes on it. */
  const valuesByTarget = new Map<string | number, Record<string, PdfFieldValue>>()
  const rowsWrites: PdfFieldPastePlan['rowsWrites'] = []
  const entries: PdfFieldPasteEntry[] = []
  const skips: PdfFieldPasteSkip[] = []
  const writtenMarkups = new Set<string>()
  let fieldsWritten = 0
  let fieldsAlreadySet = 0
  // The parts of an object over all the ticked fields, once per object as its rows split it.
  const splitIds = sample.entries.flatMap((entry) => {
    const field = ticked.has(entry.fieldId) ? matchCopiedField(fieldsDocument, entry) : null
    return field && field.kind !== 'rows' ? [field.id] : []
  })
  const partsByMarkup = new Map<string, ReturnType<typeof fieldSplit>>()
  const partsOf = (markup: PdfMarkup) => {
    const known = partsByMarkup.get(markup.id)
    if (known) return known
    const parts = fieldSplit(fieldsDocument, linearOwnRead(markup), splitIds)
    partsByMarkup.set(markup.id, parts)
    return parts
  }

  for (const entry of sample.entries) {
    const isTicked = ticked.has(entry.fieldId)
    const field = matchCopiedField(fieldsDocument, entry)
    const value = field?.kind === 'rows' ? rowsForField(entry, field) : entry.value
    const taking: PdfMarkup[] = []
    const byReason = new Map<PdfFieldSkipReason, { markups: PdfMarkup[] }>()
    const skip = (reason: PdfFieldSkipReason, markup: PdfMarkup) => {
      const known = byReason.get(reason)
      if (known) known.markups.push(markup)
      else byReason.set(reason, { markups: [markup] })
    }
    for (const markup of open) {
      if (!field) skip('no-field', markup)
      else {
        const reason =
          skipOn(fieldsDocument, field, value, markup, items) ??
          (field.kind === 'rows' && hasLockedPiece(document, markup) ? 'locked' : null)
        if (reason) skip(reason, markup)
        else taking.push(markup)
      }
    }
    const texts = [...byReason].map(([reason, { markups: skippedOn }]) => {
      const families = [...new Set(skippedOn.flatMap((each) => familyNameOf(document, each) ?? []))]
      return { reason, text: reasonText(reason, families), targets: skippedOn.length * weight }
    })
    entries.push({
      fieldId: entry.fieldId,
      matchedFieldId: field?.id ?? null,
      applies: taking.length * weight,
      skipped: texts.reduce((sum, each) => sum + each.targets, 0),
      reason: texts[0]?.text ?? null,
    })
    if (!isTicked) continue
    for (const { reason, text, targets } of texts)
      skips.push({ fieldId: entry.fieldId, name: entry.name, reason, text, targets })
    if (!field || !taking.length || (items && !pointIndexes.length)) continue
    if (field.kind === 'rows') {
      const rows = value as PdfFieldRow[]
      const ids = taking
        .filter(
          (markup) => !sameRowValues(fieldValue(fieldsDocument, markup, field.id).value, rows),
        )
        .map((markup) => markup.id)
      if (!ids.length) {
        fieldsAlreadySet++
        continue
      }
      fieldsWritten++
      for (const id of ids) writtenMarkups.add(id)
      rowsWrites.push({ fieldId: field.id, rows, ids })
      continue
    }
    let changes = false
    for (const markup of taking)
      for (const at of items ? pointIndexes : [undefined]) {
        const parts = () => partsOf(markup)
        if (readsAlready(fieldsDocument, markup, field.id, value, at, parts)) continue
        changes = true
        writtenMarkups.add(markup.id)
        const key = at ?? markup.id
        const values = valuesByTarget.get(key) ?? {}
        values[field.id] = structuredClone(value)
        valuesByTarget.set(key, values)
      }
    if (changes) fieldsWritten++
    else fieldsAlreadySet++
  }

  // Items taking the same fields go in one write, the shape a count's item groups keep.
  const itemsByFields = new Map<
    string,
    { pointIndexes: number[]; values: Record<string, PdfFieldValue> }
  >()
  if (items)
    for (const [at, values] of valuesByTarget) {
      const key = JSON.stringify(Object.keys(values))
      const known = itemsByFields.get(key)
      if (known) known.pointIndexes.push(at as number)
      else itemsByFields.set(key, { pointIndexes: [at as number], values })
    }
  const writes: PdfFieldPastePlan['writes'] = items
    ? [...itemsByFields.values()].map(({ pointIndexes: points, values }) => ({
        target: { kind: 'items', markupId: open[0].id, pointIndexes: points },
        values,
      }))
    : [...valuesByTarget].map(([id, values]) => ({
        target: { kind: 'markups', ids: [id as string] },
        values,
      }))
  const counts = {
    noun,
    skips,
    lockedTargets,
    fieldsWritten,
    fieldsAlreadySet,
    targetsWritten: items ? valuesByTarget.size : writtenMarkups.size,
  } as const
  return {
    ...counts,
    writes,
    rowsWrites,
    entries,
    writtenMarkupIds: [...writtenMarkups],
    report: reportOf(counts, sample.entries.filter((entry) => ticked.has(entry.fieldId)).length),
  }
}

// ── The write ───────────────────────────────────────────────────────────────────────────────────

/**
 * Pastes `sample`'s `ticked` fields on `target`, one undo step whatever the targets (CA13, CA15):
 * plain values through `setFieldValuesMutation`, per object since what fits differs; each Rows field
 * through `pasteFieldRowsMutation` once for all its objects, so they read as one table (OP26). Works
 * out the plan on the candidate and gives it to `onPlan` for the report. A paste with nothing to write
 * changes nothing and refuses nothing, so it leaves no undo step.
 */
export function pasteCopiedFieldsMutation(
  sample: PdfCopiedFields,
  ticked: ReadonlySet<string>,
  target: PdfFieldTarget,
  options?: MarkupCommandOptions & { onPlan?: (plan: PdfFieldPastePlan) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const plan = planFieldPaste(candidate, sample, ticked, target)
    for (const { target: each, values } of plan.writes)
      setFieldValuesMutation(each, values, options)(candidate, base)
    for (const { fieldId, rows, ids } of plan.rowsWrites)
      pasteFieldRowsMutation(ids, fieldId, rows, 'replace', options)(candidate, base)
    options?.onPlan?.(plan)
  }
}

// ── The hint ────────────────────────────────────────────────────────────────────────────────────

/** From how many items of one condition the hint is offered (CA17; "To check" item 6). */
export const SAVE_TO_CONDITION_HINT_ITEMS = 5

/**
 * `Save to condition instead` after a paste (CA17): the one condition every object written belongs
 * to, with how many items took the paste, from `SAVE_TO_CONDITION_HINT_ITEMS`. Null otherwise.
 */
export function saveToConditionHint(
  document: Pick<PdfDocument, 'records'>,
  plan: Pick<PdfFieldPastePlan, 'writtenMarkupIds' | 'targetsWritten'>,
): { typeId: string; name: string; items: number } | null {
  if (plan.targetsWritten < SAVE_TO_CONDITION_HINT_ITEMS) return null
  const ids = new Set(plan.writtenMarkupIds)
  const typeIds = new Set(
    document.records.markups
      .filter((markup) => ids.has(markup.id))
      .map((markup) => ('typeId' in markup ? markup.typeId : undefined)),
  )
  const [typeId] = typeIds
  if (typeIds.size !== 1 || !typeId) return null
  const type = document.records.measurementTypes.find((each) => each.id === typeId)
  return type && !isDefaultMeasurementType(type)
    ? { typeId, name: type.name, items: plan.targetsWritten }
    : null
}
