/**
 * What files dropped on Import takeoff project do (file drop): while the dialog is open it is the
 * window's only drop target, taking one kind per step. Project: a takeoff project (`.mdb`), loaded
 * as if chosen. Drawings: PDFs, added as with Add PDFs…; a project dropped there is refused (Back
 * to Project replaces it, so the matches by hand are never dropped by a stray drop). Report, or
 * while busy: nothing. Pure: the dialog and the tests read it.
 */
import type { DragGuess, FileDropKind } from '../../shell/file-drop/rules'

export type TakeoffImportDropStep = 'project' | 'drawings' | 'report'

export interface TakeoffImportDropState {
  step: TakeoffImportDropStep
  /** A project being read or the import running: no drop is taken. */
  busy: boolean
}

/** The kinds the dialog takes now. */
export function takeoffImportDropAccepts(state: TakeoffImportDropState): FileDropKind[] {
  if (state.busy) return []
  if (state.step === 'project') return ['takeoff']
  if (state.step === 'drawings') return ['pdf']
  return []
}

/** The overlay's label of a drop the dialog takes. */
export const TAKEOFF_IMPORT_DROP_LABELS = {
  project: 'Load takeoff project',
  drawings: 'Add as drawings',
} as const

/** Why the dialog refuses a drag (shown on the overlay's card and in the refusal toast). */
export function takeoffImportDropRefusal(state: TakeoffImportDropState, guess: DragGuess): string {
  if (state.busy) return 'Wait until the dialog is done reading'
  if (state.step === 'report') return 'Close the dialog to open files'
  if (state.step === 'project') return 'Drop an On-Screen Takeoff project (.mdb)'
  if (guess.includes('takeoff')) return 'Go Back to Project to replace the project'
  return 'Drop PDFs to add them as drawings'
}
