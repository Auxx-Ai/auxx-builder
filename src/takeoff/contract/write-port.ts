/**
 * The write port (delivery brief, "Contracts" 2, shaped by `WB-0`): the grid's one way to write a
 * cell, so project sheets, PDF files, hand rows and bids look alike to it (WB1: the sheet and the
 * drawing always match). `WB-2b` builds the port and its router; the backends are below.
 *
 * Where a write goes, and whose it is:
 *
 * | Row, field | Scope | Writes | Undo target | Backend |
 * | --- | --- | --- | --- | --- |
 * | measured, `size` `input` `category`, project sheets | takeoff | the markup, project store | `project` | `WB-2b` |
 * | measured, `size` `input` `category`, member PDF | takeoff | the markup, in that file | `file` | `WB-2b` |
 * | measured, `field` (takeoff-fields.md F5) | takeoff | the markup or its items by hand (`setFieldValueMutation`) | `project` or `file` | `workbook-writes.ts` |
 * | measured, `measure` (a correction) | takeoff | the project record | `project` | `WB-1` |
 * | hand, any but `variable` and `include` | takeoff | the project record | `project` | `WB-1` |
 * | any row, `variable` `include` | bid | `Pass.overrides`, `Pass.excluded` | `estimate` | `WB-1` |
 * | a row with no line, `include` | bid | the condition bound, or left out (WB70) | `estimate` | `WB-1` |
 *
 * The rules `WB-0` found, which no type can say:
 *
 * - **Roles first, in the port** (WB11). A background file has no Viewer or Reviewer gate: those
 *   are wired to the active document only. Admins and Editors edit; Reviewers and Viewers do not.
 * - **Project sheets:** `store.query.recordRefs({ ids })`, `await store.ensureLoaded(refs)`, then
 *   `store.run(mutation, { label })`, saved by the store's autosave. Not `runOrLoad`: these
 *   mutations find no markup in the view, so it reaches nothing.
 * - **Member PDF:** when `session.get(id)` is absent, refuse if `presence.openElsewhere('pdf', id)`
 *   (Keep mine in the other tab would lose the write), else `session.open(id, { background: true
 *   })`. Then `sheetStores.storeFor(id).run(mutation, { label })` and `sheetStores.saveNow(id)`. No
 *   PDF bytes and no reader are needed. A background file stays open so its undo holds.
 * - **Never the agent runner:** its undo would not reach Edit › Undo.
 * - **Mutations are today's:** `setMarkupInputsMutation` and the field commands, composed into one
 *   `run` for one step. `WB-2b` finds or adds the size one. A `field` cell goes through stream F's
 *   `setFieldValueMutation`: null removes the row's own value, so Reset steps one level down (F5).
 */
import type { TakeoffRow, TakeoffRowId } from './row'

/** A cell a write can name. Calculated columns and variables with Source None have none. */
export type TakeoffField =
  /** A condition input, by `AgentConditionInputField.id`. */
  | { kind: 'input'; fieldId: string }
  /** A category's value, by set id: its choice field's (the id is kept). */
  | { kind: 'category'; setId: string }
  /**
   * takeoff-fields.md F20: a project field's value by hand, by `PdfField.id` (or Repeat's fixed id).
   * A field of several values takes their names joined by commas.
   */
  | { kind: 'field'; fieldId: string }
  /** The markup's own size, as the `Depth`, `Height`, `Width` measures read it. */
  | { kind: 'size'; size: 'depth' | 'height' | 'width' }
  /** A measure, by `AgentTakeoffMeasure.name`: a correction, or a hand row's typed value. */
  | { kind: 'measure'; measure: string }
  /** Bid scope only: a variable typed for this bid, by variable id. */
  | { kind: 'variable'; variableId: string }
  /** Bid scope only: Include. */
  | { kind: 'include' }

/** What a cell is given. `null` clears it: the row follows its default or the drawing again. */
export type TakeoffWriteValue = number | string | boolean | null

/** Where a write lands: `{ scope: 'takeoff' }`, or `{ scope: 'bid', bidId }` for one bid only. */
export type TakeoffWriteScope =
  | { scope: 'takeoff'; bidId?: undefined }
  | { scope: 'bid'; bidId: string }

export type TakeoffWriteOptions = TakeoffWriteScope & {
  /** The undo step's name; absent: the port names it from the field. */
  label?: string
  /** Why (a correction, a bid override): "Verified on S-301". */
  reason?: string
}

/**
 * What the port needs of a row. `condition`: what Include binds when the bid has no line for it
 * (WB70); a row written with none answers as a row the bid does not read.
 */
export type TakeoffWriteRow = Pick<TakeoffRow, 'id' | 'projectId' | 'source'> &
  Partial<Pick<TakeoffRow, 'condition'>>

/** One cell of a batch. */
export interface TakeoffCellWrite {
  row: TakeoffWriteRow
  field: TakeoffField
  value: TakeoffWriteValue
  reason?: string
}

/**
 * Why a write did not happen, in a form the grid can show: `message` is the sentence, `code` the
 * case to style. The moment-to-moment ones are here and not on the row.
 *
 * - `role`: a Viewer or Reviewer (WB11).
 * - `open-elsewhere`: the file, or the bid's estimate, is open in another tab; the row refuses for
 *   that moment.
 * - `no-library-copy`: a member with no library copy; its rows are read-only (`TakeoffRow.readOnly`).
 * - `bid-owned`: a bid's own hand row, changed in its estimate; read-only here too.
 * - `condition-line`: a line of Unsorted, which adds up its rows (WB78); its cells take no write.
 * - `locked`: the markup or the bid's line is locked.
 * - `gone`: the row, its markup, condition or bid is no longer there.
 * - `invalid`: the field cannot hold the value, or takes no write in this scope.
 * - `conflict`: another tab saved first; nothing was overwritten.
 * - `save-failed`: the file could not be saved; the step was taken back and nothing stays.
 * - `unavailable`: no port here (the stub, a target without the PDF app).
 */
export type TakeoffRefusalCode =
  | 'role'
  | 'open-elsewhere'
  | 'no-library-copy'
  | 'bid-owned'
  | 'condition-line'
  | 'locked'
  | 'gone'
  | 'invalid'
  | 'conflict'
  | 'save-failed'
  | 'unavailable'

export interface TakeoffRefusal {
  code: TakeoffRefusalCode
  message: string
}

/** One history a step lands in: a file's, the project's, or an estimate's. No history is new. */
export type TakeoffWriteDestination =
  | { kind: 'file'; documentId: string }
  | { kind: 'project'; projectId: string }
  | { kind: 'estimate'; id: string }

/**
 * An undo step the write made. It points into the history of what changed; the grid keeps a short
 * list of these for its own edits (decision 2) and undoes them one at a time, since Edit › Undo
 * goes to the active tab, which is not a background file.
 *
 * **Undo lives in memory only.** The value is saved at once and survives a reload; the step does
 * not. A reload, or the session closing the file, loses it, and the value then stays as written
 * with Restore to before as the only way back. `lifetime` says so in every outcome, so no caller
 * can show a promise of undo the app cannot keep.
 */
export type TakeoffUndoTarget = TakeoffWriteDestination & {
  /** The step's label: `undoTakeoffWrite` refuses when the history's top step is another one. */
  label: string
  lifetime: 'until-reload'
  /** The file was closed and was opened in the background for this write. */
  openedInBackground?: true
}

/** Why a done write left no undo step. `no-change`: nothing differed, nothing was written. */
export type TakeoffNoUndo = 'no-change' | 'no-history'

/**
 * A single write: one undo step, or no step with the reason. `no-history` is a write that took with
 * no history to hold its step: `WB-1` uses it, or refuses, for a bid whose estimate is not open.
 */
export type TakeoffWriteOutcome =
  | { ok: true; undo: TakeoffUndoTarget }
  | { ok: true; undo: null; noUndo: TakeoffNoUndo }
  | { ok: false; refusal: TakeoffRefusal }

/**
 * What became of the cells bound for one destination: one undo step at most, whatever the number
 * of rows. Refused rows stay out of the step and the rest go on, so a locked markup does not stop
 * a paste; a refusal of the whole destination lists every row.
 */
export interface TakeoffStepOutcome {
  destination: TakeoffWriteDestination
  applied: readonly TakeoffRowId[]
  refused: readonly { rowId: TakeoffRowId; refusal: TakeoffRefusal }[]
  undo: TakeoffUndoTarget | null
  /** Given when `applied` is not empty and `undo` is null. */
  noUndo?: TakeoffNoUndo
}

/**
 * A batch, one step per destination: a paste within one file is one step; a paste across several
 * files is one step in each file's history, never one step overall and never a new history, so undo
 * goes file by file. `steps` are in the order they ran; a destination that fails leaves the others
 * written. `status`: `applied` every cell, `partial` some, `refused` none.
 */
export interface TakeoffBatchOutcome {
  status: 'applied' | 'partial' | 'refused'
  steps: readonly TakeoffStepOutcome[]
}

/** Undo or redo of one step. `gone`: the session lost it; `conflict`: a later step is on top. */
export type TakeoffUndoOutcome = { ok: true } | { ok: false; refusal: TakeoffRefusal }

/** What the grid writes through. Never rejects: every failure is a refusal. */
export interface TakeoffWritePort {
  /** One cell: one undo step, in the history of what it changed. */
  writeTakeoffValue(
    row: TakeoffWriteRow,
    field: TakeoffField,
    value: TakeoffWriteValue,
    options: TakeoffWriteOptions,
  ): Promise<TakeoffWriteOutcome>
  /** A paste or a fill down: `options` holds for every cell. */
  writeTakeoffValues(
    cells: readonly TakeoffCellWrite[],
    options: TakeoffWriteOptions,
  ): Promise<TakeoffBatchOutcome>
  undoTakeoffWrite(target: TakeoffUndoTarget): Promise<TakeoffUndoOutcome>
  redoTakeoffWrite(target: TakeoffUndoTarget): Promise<TakeoffUndoOutcome>
}

/** The cells bound for one destination, in one scope: exactly one undo step. */
export interface TakeoffWriteStep {
  destination: TakeoffWriteDestination
  cells: readonly TakeoffCellWrite[]
  options: TakeoffWriteOptions
}

/**
 * One side of the port. `WB-2b` writes the markups' and routes. `WB-1` writes the project record's
 * and the bids' (the latter through `EstimateLinkSource.takeoffBidWrites`).
 */
export interface TakeoffWriteBackend {
  apply(step: TakeoffWriteStep): Promise<TakeoffStepOutcome>
  undo(target: TakeoffUndoTarget): Promise<TakeoffUndoOutcome>
  redo(target: TakeoffUndoTarget): Promise<TakeoffUndoOutcome>
}
