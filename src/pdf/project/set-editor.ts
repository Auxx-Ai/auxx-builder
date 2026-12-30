/**
 * Edits of a Set from outside its panel (drawing index plan). The editor itself lives in
 * `src/persistence/set-editor.ts` since the Sets dialog, so the design app and the Estimator edit
 * sets through the same undo history; this module lends the PDF app's `PdfSetSession` to it and
 * keeps the typed session for the PDF app's own readers (agent tools, the checklist).
 */
import { lendSetEditSession } from '../../persistence/set-editor'
import type { PdfSetSession } from './session'

export {
  SetEditor,
  type SetEditOutcome,
  sharedSetEditor,
} from '../../persistence/set-editor'

let activeSession: PdfSetSession | null = null

/** The PDF app lends its set session while it is mounted; returns the unlend. */
export function lendActiveSetSession(session: PdfSetSession): () => void {
  activeSession = session
  const unlend = lendSetEditSession(session)
  return () => {
    unlend()
    if (activeSession === session) activeSession = null
  }
}
/** The PDF app's set session, or null (the PDF app is not shown). */
export const activeSetSession = (): PdfSetSession | null => activeSession
