/**
 * What the PDF app lends the workbook's ports while it is mounted: the markup backend (it needs the
 * session and the sheet stores) and the role gate. Small and free of app code, so the PDF app can
 * lend through it without loading the ports, and the ports read it without loading the PDF app.
 */
import type { ComponentType } from 'react'
import type { TakeoffScope } from './contract/row'
import type { TakeoffRefusal, TakeoffUndoTarget, TakeoffWriteBackend } from './contract/write-port'
import type { TakeoffMoveEffects, TakeoffMoveRequest } from './move-family'

/** Bulk move out of Unsorted (WB22): these conditions into family `familyId`. */
export interface TakeoffFamilyMoveRequest {
  projectId: string
  conditions: readonly { scope: TakeoffScope; conditionId: string }[]
  familyId: string
  label: string
}

/** What a move came to: at most one undo step per history. */
export interface TakeoffFamilyMoved {
  moved: { conditionId: string; name: string; keeps: readonly string[] }[]
  refused: { conditionId: string; message: string }[]
  undo: TakeoffUndoTarget[]
  /** Of those, the steps on project sheets, whose history is the markups' (`write-router`). */
  sheetSteps?: TakeoffUndoTarget[]
  /** Rows moved. */
  rows?: number
}

/** WB69, WB80: a condition's sizes, one undo step per history. */
export interface TakeoffSizesRequest {
  projectId: string
  conditions: readonly { scope: TakeoffScope; conditionId: string }[]
  /** `accept-name`: what each name reads. `reset`: the family's value of input `fieldId`. */
  action: { kind: 'accept-name' } | { kind: 'reset'; fieldId: string }
  label: string
}

/** What a sizes request came to. */
export interface TakeoffSizesDone {
  /** The conditions that changed. */
  changed: readonly string[]
  refused: { conditionId: string; message: string }[]
  undo: TakeoffUndoTarget[]
}

/** What a workbook's Rows cell opens: the same table as the Inspector's (the plan's "Workbook"). */
export interface TakeoffRowsEditorProps {
  scope: TakeoffScope
  markupId: string
  fieldId: string
  /** A write took: the step, for the workbook's undo list. */
  onStep(undo: TakeoffUndoTarget): void
  /** Takes back the last step, for a paste's toast. */
  onUndo(): void
}

export interface TakeoffMarkupLend {
  writes: TakeoffWriteBackend
  /** The Rows cell's table; absent: the cell only reads. */
  RowsEditor?: ComponentType<TakeoffRowsEditorProps>
  moveToFamily(request: TakeoffFamilyMoveRequest): Promise<TakeoffFamilyMoved>
  /** The $ effect per bid of a move, nothing written. */
  moveEffects(request: TakeoffMoveRequest): Promise<TakeoffMoveEffects | TakeoffRefusal>
  /** Whole conditions or chosen rows into another family. */
  moveAcross(request: TakeoffMoveRequest): Promise<TakeoffFamilyMoved>
  /** WB69, WB80: Reset to family, or what the names read, confirmed. */
  setSizes(request: TakeoffSizesRequest): Promise<TakeoffSizesDone>
  /** Why this person cannot change rows of `projectId` or file `documentId`; null: can. */
  editRefusal(projectId: string, documentId?: string): TakeoffRefusal | null
  /**
   * Why this person cannot act on a sign-off of `projectId` (WB11): `review` a Reviewer may,
   * `author` only an Admin or Editor. Null: can.
   */
  signOffRefusal(projectId: string, part: 'author' | 'review'): TakeoffRefusal | null
}

let lent: TakeoffMarkupLend | null = null
const listeners = new Set<() => void>()

/** Lends `lend`; returns the unregistration. */
export function lendTakeoffMarkupWrites(lend: TakeoffMarkupLend): () => void {
  lent = lend
  for (const listener of [...listeners]) listener()
  return () => {
    if (lent !== lend) return
    lent = null
    for (const listener of [...listeners]) listener()
  }
}

/** What is lent now, or null. */
export const takeoffMarkupWrites = (): TakeoffMarkupLend | null => lent

/** The PDF app saw the takeoff move: a markup drawn or changed, so the workbook reads again. */
export function notifyTakeoffChanged(): void {
  for (const listener of [...listeners]) listener()
}

/** Calls `listener` when what is lent changes, or the takeoff moved. */
export function onTakeoffMarkupWrites(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
