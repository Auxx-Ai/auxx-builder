/**
 * What the workbook has selected, and what it asks of the app around it. The workbook lives in
 * `src/takeoff` and the Inspector and the Conditions panel in the PDF app, which do not import each
 * other's state, so both sides read this store, as `template-link.ts` does for the Set up link.
 */
import { useSyncExternalStore } from 'react'
import type { TakeoffUndoTarget } from './contract/write-port'

/** What the Inspector shows while the workbook is the active tile. */
export type WorkbookInspection =
  | {
      kind: 'condition'
      projectId: string
      scopeId: string
      conditionId: string
      name: string
    }
  | { kind: 'family'; projectId: string; familyId: string; name: string }
  /**
   * workbook-to-estimate.md, `WE-1c`: a work item of the book's template on tab `groupId` (a header
   * clicked), or with `fieldId` null the New state (+ Work item). `rows`: the tab's first rows as the
   * grid shows them, for the panel's examples, kept current by the workbook.
   */
  | {
      kind: 'workItem'
      projectId: string
      bookId: string
      groupId: string
      fieldId: string | null
      name: string
      rows?: readonly WorkbookWorkItemRow[]
    }

/** A row of the tab as the work item panel's examples read it (`WorkItemExampleRow`). */
export interface WorkbookWorkItemRow {
  name: string
  quantity: string | null
  values: Readonly<Record<string, string | null>>
  /** The row's top family, by name: the panel shows that family's formula. */
  family?: string
}

/** A condition made from the workbook, in the app's own condition dialog. */
export type WorkbookConditionRequest =
  | { kind: 'new'; projectId: string; familyId?: string }
  | { kind: 'duplicate'; projectId: string; scopeId: string; conditionId: string }
  /**
   * A project-only family (WB23), and `conditions` moved into it once it is made (WB65); Cancel
   * makes nothing. `onDone`: the steps it made, for the workbook's Undo, and what to say; absent,
   * the app says it.
   */
  | {
      kind: 'new-family'
      projectId: string
      conditions: readonly { scopeId: string; conditionId: string }[]
      onDone?: (undo: readonly TakeoffUndoTarget[], text: string) => void
    }
  /** The project's Apply template preview (WB25), for a project with none. */
  | { kind: 'apply-template'; projectId: string }
  /** The app's family dialog, for a family with no book behind it (WB23). */
  | { kind: 'edit-family'; projectId: string; familyId: string }
  /** The app's Add to the book dialog (WB23). */
  | { kind: 'add-to-book'; projectId: string; familyId: string }

let inspection: WorkbookInspection | null = null
let inspectorAsked = 0
const listeners = new Set<() => void>()
const conditionListeners = new Set<(request: WorkbookConditionRequest) => void>()

const emit = () => {
  for (const listener of [...listeners]) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const sameInspection = (a: WorkbookInspection | null, b: WorkbookInspection | null) =>
  JSON.stringify(a) === JSON.stringify(b)

/** Sets what the Inspector shows; `open` also asks the app to open it. */
export function setWorkbookInspection(next: WorkbookInspection | null, open = false): void {
  if (sameInspection(inspection, next) && !open) return
  inspection = next
  if (open) inspectorAsked += 1
  emit()
}

export const workbookInspection = () => inspection

export const useWorkbookInspection = () =>
  useSyncExternalStore(subscribe, workbookInspection, workbookInspection)

/** Moves each time the workbook asks for the Inspector: the app opens it on a change. */
export const useWorkbookInspectorAsked = () =>
  useSyncExternalStore(
    subscribe,
    () => inspectorAsked,
    () => inspectorAsked,
  )

/** A condition to move: Move to family opens on it, with `familyId` chosen when given (WB32). */
export interface WorkbookMoveRequest {
  scopeId: string
  conditionId: string
  familyId?: string
}

const moveListeners = new Set<(request: WorkbookMoveRequest) => void>()

/** The Inspector asks the workbook for Move to family; false where it is not mounted. */
export function requestWorkbookMove(request: WorkbookMoveRequest): boolean {
  if (!moveListeners.size) return false
  for (const listener of [...moveListeners]) listener(request)
  return true
}

/** The workbook listens for moves; returns the unregistration. */
export function onWorkbookMoveRequest(listener: (request: WorkbookMoveRequest) => void) {
  moveListeners.add(listener)
  return () => {
    moveListeners.delete(listener)
  }
}

/** The Inspector's Reset to family, or a name's size confirmed (WB69, WB80). */
export interface WorkbookSizesRequest {
  conditions: readonly { scopeId: string; conditionId: string }[]
  action: { kind: 'accept-name' } | { kind: 'reset'; fieldId: string }
}

const sizesListeners = new Set<(request: WorkbookSizesRequest) => void>()

/** The Inspector asks the workbook to change sizes, so its Undo holds the step. */
export function requestWorkbookSizes(request: WorkbookSizesRequest): boolean {
  if (!sizesListeners.size) return false
  for (const listener of [...sizesListeners]) listener(request)
  return true
}

/** The workbook listens for size changes; returns the unregistration. */
export function onWorkbookSizesRequest(listener: (request: WorkbookSizesRequest) => void) {
  sizesListeners.add(listener)
  return () => {
    sizesListeners.delete(listener)
  }
}

/** Asks the app for its condition dialog; false where nothing listens (the embed). */
export function requestWorkbookCondition(request: WorkbookConditionRequest): boolean {
  if (!conditionListeners.size) return false
  for (const listener of [...conditionListeners]) listener(request)
  return true
}

/** The app listens for condition requests; returns the unregistration. */
export function onWorkbookConditionRequest(
  listener: (request: WorkbookConditionRequest) => void,
): () => void {
  conditionListeners.add(listener)
  return () => {
    conditionListeners.delete(listener)
  }
}
