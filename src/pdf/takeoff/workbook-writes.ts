/**
 * The markup side of the takeoff write port (`src/takeoff/contract/write-port.ts`, shaped by
 * `WB-0`): a size, input or category of a measured row, written on its markup so the sheet and the
 * drawing always match (WB1). Cells of one destination are one `run`, so one undo step in that
 * file's or the project's history; a refused markup stays out and the rest go on.
 *
 * - **Member PDF.** Closed here: refused when another tab has it open (Keep mine there would lose
 *   the write), else opened in the background, where it stays so its undo holds. No PDF bytes are
 *   needed. Saved at once; a save that fails takes the step back.
 * - **Project sheets.** Their markups are project records, written through the project's session:
 *   the open one, else opened with no tab and held (`openProject`), so no Sheets tab is needed.
 *   `recordRefs`, `ensureLoaded`, `run`, saved by the store's autosave. Never `runOrLoad`: these
 *   mutations find no markup in the view.
 * - **No library copy:** a member without one takes no write, open or not.
 * - **Fields**: a field cell is a value by hand, written through stream F's `setFieldValueMutation`
 *   on the markup, or on the items of an item group's row (F17, level 1). Null removes what the row
 *   holds there, so Reset steps one level down. A measure is the drawing's (F3); a field the
 *   drawing reads stays per count (F17). A Linear's row of a value set writes that set's segments;
 *   what a segment cannot hold is refused with its reason. A value equal to the Linear's own folds
 *   the row away, as in the Inspector.
 */
import type { CommitOptions, HistoryMutation } from '../../shell/history/document-history'
import type { TakeoffRowId } from '../../takeoff/contract/row'
import type {
  TakeoffCellWrite,
  TakeoffRefusal,
  TakeoffWriteValue,
  TakeoffStepOutcome,
  TakeoffUndoOutcome,
  TakeoffUndoTarget,
  TakeoffWriteBackend,
  TakeoffWriteStep,
} from '../../takeoff/contract/write-port'
import { itemGroupOfZones, levelZoneId } from '../../project-records/takeoff-rows'
import { type PdfCountItemPatch, setCountItemValuesMutation } from '../commands/count-points'
import type { PdfCommandResult } from '../commands/history'
import { setMarkupInputsMutation } from '../commands/inputs'
import { refuse } from '../commands/markups'
import { setMeasurementOverridesMutation } from '../commands/measurement-types'
import { setFieldValueMutation } from '../commands/fields'
import {
  isMeasureFieldId,
  type PdfField,
  type PdfFieldValue,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from '../model/field'
import { countItemPieceOf, countItemPieces } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfConditionInputValue } from '../model/measurement-type'
import type { PageRef, RecordRef } from '../store/types'
import { categoryKey } from '../model/zone'
import { segmentFieldRefusal } from '../model/linear-segments'
import {
  fieldAllowsNegative,
  FIXED_INPUT_IDS,
  isLevelsField,
} from '../../project-records/fixed-fields'
import { ensureViewingFields, type PdfSizeRecords } from '../model/condition-inputs'

/** A store's part the writes use. */
export interface WorkbookStore {
  query: { recordRefs(filter: { ids: readonly string[] }): readonly RecordRef[] }
  run(mutate: HistoryMutation<PdfDocument>, options?: CommitOptions): PdfCommandResult
  ensureLoaded?(refs: readonly PageRef[]): Promise<void>
  undo(): boolean
  redo(): boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
}

export interface WorkbookWriteDeps {
  /** The file open in the session, with its history, else undefined. */
  openFile(
    documentId: string,
  ): { history?: { undoLabel?: string; redoLabel?: string } | null } | undefined
  /** Opens a closed file in the background (no tab, stays open); what became of it. */
  openInBackground(documentId: string): Promise<{ status: string; message?: string }>
  openElsewhere(documentId: string): Promise<boolean>
  hasLibraryCopy(documentId: string): Promise<boolean>
  fileStore(documentId: string): WorkbookStore | null
  /** The project's open store, or null with none of its Sheets tabs open and no write holding it. */
  projectStore(projectId: string): WorkbookStore | null
  /**
   * The project's store, its session opened with no tab when no Sheets tab has it (held while the
   * workbook may write and undo); null when it cannot be opened.
   */
  openProject?(projectId: string): Promise<WorkbookStore | null>
  saveFile(
    documentId: string,
  ): Promise<{ saved: true } | { saved: false; reason: string; paused: boolean }>
}

const ELSEWHERE: TakeoffRefusal = {
  code: 'open-elsewhere',
  message: 'This PDF is open in another tab. Change the row there, or close that tab.',
}
const NO_COPY: TakeoffRefusal = {
  code: 'no-library-copy',
  message: 'This PDF has no copy in the library, so its rows cannot be changed.',
}
const NO_PROJECT_STORE: TakeoffRefusal = {
  code: 'unavailable',
  message: 'The project’s takeoff could not be opened, so this row was not changed.',
}

const isTextOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string'

/**
 * A refusal found while a mutation runs, with its code: a field's kind is read from the document,
 * so a value it cannot hold is only known there.
 */
class CellRefusal extends Error {
  constructor(readonly refusal: TakeoffRefusal) {
    super(refusal.message)
  }
}

const refuseCell = (code: TakeoffRefusal['code'], message: string): never => {
  throw new CellRefusal({ code, message })
}

/** Field `fieldId` of `document`: the project's, or Repeat's definition (F18). */
const projectFieldOf = (
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
): Readonly<PdfField> | undefined =>
  fieldId === REPEAT_FIELD_ID
    ? REPEAT_FIELD
    : document.records.fields?.find((field) => field.id === fieldId)

/**
 * What a typed cell of `field` holds (F5): a choice's name, or names joined by commas for a field
 * of several values; yes or no; a number (a length in mm). Null clears it. A refusal says why not.
 */
export function fieldWriteValue(
  field: Readonly<PdfField>,
  value: TakeoffWriteValue,
): PdfFieldValue | null | TakeoffRefusal {
  if (value === null) return null
  switch (field.kind) {
    case 'choice': {
      if (typeof value !== 'string') return { code: 'invalid', message: 'Choose a value.' }
      if (!field.several) return value.trim() || null
      const names = value
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
      return names.length ? names : null
    }
    case 'boolean':
      if (typeof value === 'boolean') return value
      if (typeof value === 'string' && /^(yes|true)$/i.test(value.trim())) return true
      if (typeof value === 'string' && /^(no|false)$/i.test(value.trim())) return false
      return { code: 'invalid', message: 'Choose Yes or No.' }
    default: {
      const number = typeof value === 'number' ? value : Number(String(value).trim())
      if (!Number.isFinite(number) || (typeof value === 'string' && !value.trim()))
        return { code: 'invalid', message: 'Type a number.' }
      if (field.id === REPEAT_FIELD_ID && number <= 0)
        return { code: 'invalid', message: 'Type a number above 0.' }
      if (field.kind === 'length' && number < 0 && !fieldAllowsNegative(field))
        return { code: 'invalid', message: 'Type a length of 0 or more.' }
      return number
    }
  }
}

const FIELD_ITEMS_MESSAGE = 'The drawing reads this field, so it stays on the count, not its items.'
const FIELD_TAGS_MESSAGE = 'Tags are held per edge: pick the edge to change them.'
const FIELD_LEVEL_MESSAGE =
  'This row is one copy of its object. Change its copies on the object in the Inspector.'

/** The values a copies field holds on an object, in order: several names, one, or none. */
const copiesHeld = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : typeof value === 'string'
      ? [value]
      : []

/** The piece of `markup`'s value set or item group `groupId`; undefined: no such row now. */
const pieceOfGroup = (markup: PdfMarkup | undefined, groupId: string) => {
  const piece = markup
    ? countItemPieces(markup).find((entry) => countItemPieceOf(entry)?.groupId === groupId)
    : undefined
  return piece && countItemPieceOf(piece)
}

const SEGMENT_ROW_GONE =
  'This row of segments is gone: their values changed. Change the row that holds them now.'

/** Writes `next` of `field` on the segments of the Linear `linear`'s row `groupId`. */
function writeSegmentRow(
  document: PdfDocument,
  base: PdfDocument,
  linear: PdfMarkup,
  groupId: string,
  field: Readonly<PdfField>,
  next: PdfFieldValue | null,
) {
  // A tags field is held per edge, not per row.
  const why = field.several === 'tags' ? FIELD_TAGS_MESSAGE : segmentFieldRefusal(field)
  if (why) return refuseCell('invalid', why)
  const held = pieceOfGroup(linear, groupId)
  if (!held) return refuseCell('gone', SEGMENT_ROW_GONE)
  setFieldValueMutation(
    { kind: 'segments', markupId: linear.id, segmentIndexes: held.indexes },
    field.id,
    next,
  )(document, base)
}

/**
 * A field cell of a measured row (F5, F17): on the markups `ids`, or with `groupId` on that item
 * group's items of each, whose row it is.
 */
function fieldCellMutation(
  ids: readonly string[],
  groupId: string | null,
  { row, field, value }: TakeoffCellWrite & { field: { kind: 'field' } },
): HistoryMutation<PdfDocument> | TakeoffRefusal {
  const { fieldId } = field
  if (isMeasureFieldId(fieldId))
    return { code: 'invalid', message: 'A measure is the drawing’s: it takes no value by hand.' }
  const zones = row.source.kind === 'measured' ? row.source.zones : []
  return (document, base) => {
    const held = projectFieldOf(document, fieldId)
    if (!held) return refuseCell('gone', 'That field is no longer in the project.')
    const next = fieldWriteValue(held, value)
    if (next !== null && typeof next === 'object' && 'code' in next)
      return refuseCell(next.code, next.message)
    // F11: a row per copy is one value of the object's several: its `zones` entry names the copy
    // (`levelZoneId` of the choice's id; '' the first value held, as the port writes it), and the
    // cell replaces that one value by hand, the others kept.
    const copyZone = isLevelsField(held) ? zones.find((zone) => zone.setId === fieldId) : undefined
    if (copyZone) {
      if (groupId !== null) return refuseCell('invalid', FIELD_LEVEL_MESSAGE)
      if (next !== null && typeof next !== 'string')
        return refuseCell('invalid', FIELD_LEVEL_MESSAGE)
      for (const id of ids) {
        const markup = document.records.markups.find((entry) => entry.id === id)
        if (!markup) continue
        // The markup's hand list (N6: a level row reads its own copy); not held by hand, there is
        // one copy, which the value replaces.
        const own = (markup as { fields?: Record<string, unknown> }).fields?.[fieldId]
        const byHand = copiesHeld(own)
        if (!byHand.length) {
          setFieldValueMutation(
            { kind: 'markups', ids: [id] },
            fieldId,
            next === null ? null : [next],
          )(document, base)
          continue
        }
        const order = (name: string) => {
          const at = (held.choices ?? []).findIndex(
            (each) => categoryKey(each.name) === categoryKey(name),
          )
          return at < 0 ? Number.MAX_SAFE_INTEGER : at
        }
        const values = byHand
        // '' is the first value held, in choice order; else the choice of `levelZoneId(choice.id)`.
        const first = [...values].sort((a, b) => order(a) - order(b))[0]
        const at = copyZone.zoneId
          ? values.findIndex((name) => {
              const choice = held.choices?.find(
                (each) => categoryKey(each.name) === categoryKey(name),
              )
              return (
                levelZoneId(choice?.id ?? categoryKey(name)) === copyZone.zoneId ||
                levelZoneId(categoryKey(name)) === copyZone.zoneId
              )
            })
          : values.indexOf(first)
        if (at < 0) return refuseCell('invalid', FIELD_LEVEL_MESSAGE)
        const replaced = values.flatMap((name, index) =>
          index !== at ? [name] : next === null ? [] : [next],
        )
        const kept = replaced.filter(
          (name, index) =>
            replaced.findIndex((other) => categoryKey(other) === categoryKey(name)) === index,
        )
        setFieldValueMutation(
          { kind: 'markups', ids: [id] },
          fieldId,
          kept.length ? kept : null,
        )(document, base)
      }
      return
    }
    if (groupId === null)
      return setFieldValueMutation({ kind: 'markups', ids }, fieldId, next)(document, base)
    for (const id of ids) {
      const markup = document.records.markups.find((entry) => entry.id === id)
      if (markup?.kind === 'measure-polylength') {
        writeSegmentRow(document, base, markup, groupId, held, next)
        continue
      }
      if (held.drawingReads) return refuseCell('invalid', FIELD_ITEMS_MESSAGE)
      const items = pieceOfGroup(markup, groupId)
      if (!items) continue
      setFieldValueMutation(
        { kind: 'items', markupId: id, pointIndexes: items.indexes },
        fieldId,
        next,
      )(document, base)
    }
  }
}

/**
 * A cell of the row of an item group: written on the group, whose every item is picked, so the
 * group changes in place and its row stays; on the count it would move another row and leave this
 * one as it was.
 */
function itemCellMutation(
  ids: readonly string[],
  groupId: string,
  { field, value }: TakeoffCellWrite,
): HistoryMutation<PdfDocument> | TakeoffRefusal {
  let patch: PdfCountItemPatch
  if (field.kind === 'input') {
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
      if (value !== null) return { code: 'invalid', message: 'That input cannot hold this value.' }
    patch = { inputValues: { [field.fieldId]: value as PdfConditionInputValue | null } }
  } else if (field.kind === 'size' && field.size === 'height') {
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0))
      return { code: 'invalid', message: 'Type a length above 0.' }
    patch = { heightMm: value }
  } else return { code: 'invalid', message: 'That cell is not written on these items.' }
  return (document, base) => {
    for (const id of ids) {
      const markup = document.records.markups.find((entry) => entry.id === id)
      if (markup?.kind === 'measure-polylength') {
        const fieldId = field.kind === 'input' ? field.fieldId : FIXED_INPUT_IDS.heightMm
        const of = projectFieldOf(document, fieldId)
        if (!of) return refuseCell('gone', 'That field is no longer in the project.')
        writeSegmentRow(document, base, markup, groupId, of, value as PdfFieldValue | null)
        continue
      }
      const held = pieceOfGroup(markup, groupId)
      if (!held) continue
      setCountItemValuesMutation({ markupId: id, indexes: held.indexes }, patch)(document, base)
    }
  }
}

/** The mutation of one markup's cells, or why the cell cannot be written. */
export function cellMutation(
  cell: TakeoffCellWrite,
): HistoryMutation<PdfDocument> | TakeoffRefusal {
  const { row, field, value } = cell
  if (row.source.kind !== 'measured') return { code: 'invalid', message: 'That row has no markup.' }
  // A linked item's row is every piece's: what is typed on it holds on each.
  const ids = [...(row.source.pieces ?? [row.source.markupId])]
  const groupId = itemGroupOfZones(row.source.zones)
  if (field.kind === 'field') return fieldCellMutation(ids, groupId, { ...cell, field })
  // A category cell is its choice field's (a set's field keeps its id).
  if (field.kind === 'category') {
    if (!isTextOrNull(value)) return { code: 'invalid', message: 'Choose a value.' }
    const text = value?.trim() || null
    return fieldCellMutation(ids, groupId, {
      ...cell,
      field: { kind: 'field', fieldId: field.setId },
      value: text,
    })
  }
  if (groupId !== null) return itemCellMutation(ids, groupId, cell)
  if (field.kind === 'input') {
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
      if (value !== null) return { code: 'invalid', message: 'That input cannot hold this value.' }
    return setMarkupInputsMutation(ids, { [field.fieldId]: value as PdfConditionInputValue | null })
  }
  if (field.kind === 'size') {
    if (field.size === 'width')
      return { code: 'invalid', message: 'Width belongs to the condition.' }
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0))
      return { code: 'invalid', message: 'Type a length above 0.' }
    return setMeasurementOverridesMutation(ids, {
      quantities: field.size === 'depth' ? { depthMm: value } : { heightMm: value },
    })
  }
  return { code: 'invalid', message: 'That cell is not written on the markup.' }
}

const failed = (cells: readonly TakeoffCellWrite[], refusal: TakeoffRefusal) =>
  cells.map((cell) => ({ rowId: cell.row.id, refusal }))

/** A setup edit in one file's history, opened and saved as a row write is. */
export interface WorkbookFileSteps {
  runSetup(
    documentId: string,
    mutate: HistoryMutation<PdfDocument>,
    label: string,
  ): Promise<{ undo: TakeoffUndoTarget | null } | { refusal: TakeoffRefusal }>
  /** The same on project sheets, the markups `markupIds` loaded first. */
  runSheets(
    projectId: string,
    mutate: HistoryMutation<PdfDocument>,
    label: string,
    markupIds: readonly string[],
  ): Promise<{ undo: TakeoffUndoTarget | null } | { refusal: TakeoffRefusal }>
}

/** Opens a member PDF as a write would, so its rows can be read first (a Rows cell's table). */
export interface WorkbookFilePrepare {
  prepareFile(documentId: string): Promise<{ ok: true } | { refusal: TakeoffRefusal }>
}

/** The backend over `deps`. */
export function createWorkbookMarkupWrites(
  deps: WorkbookWriteDeps,
): TakeoffWriteBackend & WorkbookFileSteps & WorkbookFilePrepare {
  /** One `run`: what took, and what a markup refused. */
  const runCells = (store: WorkbookStore, cells: readonly TakeoffCellWrite[], label: string) => {
    const applied: TakeoffRowId[] = []
    let refused: { rowId: TakeoffRowId; refusal: TakeoffRefusal }[] = []
    const plans = cells.map((cell) => ({ cell, mutate: cellMutation(cell) }))
    const result = store.run(
      (...context) => {
        applied.length = 0
        refused = []
        for (const { cell, mutate } of plans) {
          if (typeof mutate !== 'function') {
            refused.push({ rowId: cell.row.id, refusal: mutate })
            continue
          }
          try {
            mutate(...context)
            applied.push(cell.row.id)
          } catch (error) {
            if (error instanceof CellRefusal) {
              refused.push({ rowId: cell.row.id, refusal: error.refusal })
              continue
            }
            const message = error instanceof Error ? error.message : String(error)
            refused.push({
              rowId: cell.row.id,
              refusal: { code: /lock/i.test(message) ? 'locked' : 'gone', message },
            })
          }
        }
      },
      { label },
    )
    return { result, applied, refused }
  }

  const outcomeOf = (
    step: TakeoffWriteStep,
    label: string,
    ran: ReturnType<typeof runCells>,
    openedInBackground: boolean,
  ): TakeoffStepOutcome => {
    const { destination, cells } = step
    const { result, applied, refused } = ran
    if (result.status === 'rejected')
      return {
        destination,
        applied: [],
        refused: failed(cells, {
          code: 'invalid',
          message: result.errors[0] ?? 'The takeoff refused this.',
        }),
        undo: null,
      }
    if (result.status === 'stale')
      return {
        destination,
        applied: [],
        refused: failed(cells, { code: 'conflict', message: 'The drawing changed; try again.' }),
        undo: null,
      }
    if (result.status === 'no-change')
      return {
        destination,
        applied,
        refused,
        undo: null,
        ...(applied.length ? { noUndo: 'no-change' as const } : {}),
      }
    const undo: TakeoffUndoTarget = {
      ...destination,
      label,
      lifetime: 'until-reload',
      ...(openedInBackground ? { openedInBackground: true as const } : {}),
    }
    return { destination, applied, refused, undo }
  }

  /** File `documentId`'s store, opened in the background if closed; or why it cannot be written. */
  const openStore = async (
    documentId: string,
  ): Promise<{ store: WorkbookStore; opened: boolean } | TakeoffRefusal> => {
    if (!(await deps.hasLibraryCopy(documentId).catch(() => false))) return NO_COPY
    let opened = false
    if (!deps.openFile(documentId)) {
      if (await deps.openElsewhere(documentId).catch(() => false)) return ELSEWHERE
      const open = await deps
        .openInBackground(documentId)
        .catch((error: unknown) => ({ status: 'failed', message: String(error) }))
      if (open.status !== 'opened')
        return { code: 'unavailable', message: open.message ?? 'This PDF could not be opened.' }
      opened = true
    }
    const store = deps.fileStore(documentId)
    return store ? { store, opened } : { code: 'unavailable', message: 'This PDF is not open.' }
  }

  const applyFile = async (step: TakeoffWriteStep, documentId: string, label: string) => {
    const { cells, destination } = step
    const refuseAll = (refusal: TakeoffRefusal): TakeoffStepOutcome => ({
      destination,
      applied: [],
      refused: failed(cells, refusal),
      undo: null,
    })
    const open = await openStore(documentId)
    if ('code' in open) return refuseAll(open)
    const { store, opened } = open
    const outcome = outcomeOf(step, label, runCells(store, cells, label), opened)
    if (!outcome.undo) return outcome
    const saved = await deps.saveFile(documentId)
    if (saved.saved) return outcome
    // Nothing stays in memory that the file does not hold (`save-failed` in the contract).
    store.undo()
    return refuseAll({
      code: saved.paused ? 'conflict' : 'save-failed',
      message: saved.reason,
    })
  }

  /** The project's store: the open one, else its session opened with no tab. */
  const projectStoreOf = async (projectId: string) =>
    deps.projectStore(projectId) ?? (await deps.openProject?.(projectId)) ?? null

  const applyProject = async (step: TakeoffWriteStep, projectId: string, label: string) => {
    const { cells, destination } = step
    const store = await projectStoreOf(projectId)
    if (!store)
      return {
        destination,
        applied: [],
        refused: failed(cells, NO_PROJECT_STORE),
        undo: null,
      } satisfies TakeoffStepOutcome
    const ids = cells.flatMap((cell) =>
      cell.row.source.kind === 'measured'
        ? (cell.row.source.pieces ?? [cell.row.source.markupId])
        : [],
    )
    await store.ensureLoaded?.(store.query.recordRefs({ ids }).map((row) => row.ref))
    return outcomeOf(step, label, runCells(store, cells, label), false)
  }

  /** The target's store, or the refusal. */
  const storeOf = (target: TakeoffUndoTarget) =>
    target.kind === 'file'
      ? deps.fileStore(target.documentId)
      : target.kind === 'project'
        ? deps.projectStore(target.projectId)
        : null

  const move = async (target: TakeoffUndoTarget, redo: boolean): Promise<TakeoffUndoOutcome> => {
    const store = storeOf(target)
    if (!store)
      return { ok: false, refusal: { code: 'gone', message: 'This step can no longer be undone.' } }
    if (target.kind === 'file') {
      const history = deps.openFile(target.documentId)?.history
      const top = redo ? history?.redoLabel : history?.undoLabel
      if (top !== undefined && top !== target.label)
        return {
          ok: false,
          refusal: { code: 'conflict', message: `A later step comes first: ${top}.` },
        }
    }
    if (!(redo ? store.canRedo : store.canUndo) || !(redo ? store.redo() : store.undo()))
      return { ok: false, refusal: { code: 'gone', message: 'This step can no longer be undone.' } }
    if (target.kind === 'file') {
      const saved = await deps.saveFile(target.documentId)
      if (!saved.saved)
        return { ok: false, refusal: { code: 'save-failed', message: saved.reason } }
    }
    return { ok: true }
  }

  return {
    async prepareFile(documentId) {
      const open = await openStore(documentId)
      return 'code' in open ? { refusal: open } : { ok: true }
    },
    async runSetup(documentId, mutate, label) {
      const open = await openStore(documentId)
      if ('code' in open) return { refusal: open }
      const { store, opened } = open
      const result = store.run(mutate, { label })
      if (result.status === 'no-change') return { undo: null }
      if (result.status !== 'committed')
        return {
          refusal: {
            code: result.status === 'stale' ? 'conflict' : 'invalid',
            message:
              result.status === 'rejected'
                ? (result.errors[0] ?? 'The takeoff refused this.')
                : 'The drawing changed; try again.',
          },
        }
      const saved = await deps.saveFile(documentId)
      if (!saved.saved) {
        store.undo()
        return {
          refusal: { code: saved.paused ? 'conflict' : 'save-failed', message: saved.reason },
        }
      }
      return {
        undo: {
          kind: 'file',
          documentId,
          label,
          lifetime: 'until-reload',
          ...(opened ? { openedInBackground: true as const } : {}),
        },
      }
    },
    async runSheets(projectId, mutate, label, markupIds) {
      const store = await projectStoreOf(projectId)
      if (!store) return { refusal: NO_PROJECT_STORE }
      await store.ensureLoaded?.(store.query.recordRefs({ ids: markupIds }).map((row) => row.ref))
      const result = store.run(mutate, { label })
      if (result.status === 'no-change') return { undo: null }
      if (result.status !== 'committed')
        return {
          refusal: {
            code: result.status === 'stale' ? 'conflict' : 'invalid',
            message:
              result.status === 'rejected'
                ? (result.errors[0] ?? 'The takeoff refused this.')
                : 'The drawing changed; try again.',
          },
        }
      return { undo: { kind: 'project', projectId, label, lifetime: 'until-reload' } }
    },
    async apply(step) {
      const label = step.options.label ?? 'Edit takeoff row'
      const { destination } = step
      if (destination.kind === 'file') return applyFile(step, destination.documentId, label)
      if (destination.kind === 'project') return applyProject(step, destination.projectId, label)
      return {
        destination,
        applied: [],
        refused: failed(step.cells, {
          code: 'invalid',
          message: 'That write is not for a markup.',
        }),
        undo: null,
      }
    },
    undo: (target) => move(target, false),
    redo: (target) => move(target, true),
  }
}

/**
 * takeoff-fields.md F20: the field columns family `folderId`'s tab hides, saved on the family
 * (`PdfTakeoffFolder.hiddenFields`): every one of `fieldIds` hidden and no other; empty shows them
 * all. A template's tab hides what its book's group says (`TakeoffTemplateGroup.hiddenFields`), which
 * the book edits. One undo step where it runs (`runSetup`, `runSheets`). The family's dialog writes
 * it (Hidden columns, `field-defaults-section.tsx`).
 */
export function setFolderHiddenFieldsMutation(
  folderId: string,
  fieldIds: readonly string[],
): HistoryMutation<PdfDocument> {
  return (document) => {
    const folder = document.records.takeoffFolders.find((entry) => entry.id === folderId)
    if (!folder) return refuse('That family is no longer in the takeoff.')
    const ids = [...new Set(fieldIds)].filter((id) => !isMeasureFieldId(id))
    // TP1: they are offered before anything set them, and join the list here.
    ensureViewingFields(document.records as PdfSizeRecords, ids)
    if (ids.length) folder.hiddenFields = ids
    else delete folder.hiddenFields
  }
}
