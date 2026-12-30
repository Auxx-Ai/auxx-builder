/**
 * PDFs just added to a project: the project drops of Project Home (`src/ui/project-home/
 * project-files.ts`) and the Set panel's From disk… announce the new PDF members here, and the PDF
 * side listens (`watchVolumeIntake`, `src/pdf/volume-split/intake.ts`) to index them in the
 * background and offer a split by discipline. Announcements made before anything listens (the
 * drawing index loads lazily) wait here, the newest `PDF_INTAKE_WAITING` of them, and go to the
 * first listener. Kind-neutral and design-free.
 */

export interface PdfIntake {
  /** The project the PDFs were added to. */
  projectId: string
  /** The new PDF members' documents. */
  documentIds: readonly string[]
}

type Listener = (intake: PdfIntake) => void

/** Announcements kept while nothing listens. */
const PDF_INTAKE_WAITING = 20

const listeners = new Set<Listener>()
let waiting: PdfIntake[] = []

/** Listens to new PDF members; an announcement waiting is handed over at once. Returns the unlisten. */
export function onPdfIntake(listener: Listener): () => void {
  listeners.add(listener)
  const held = waiting
  waiting = []
  for (const intake of held) listener(intake)
  return () => listeners.delete(listener)
}

/** Announces PDFs added to a project (nothing for none). */
export function announcePdfIntake(intake: PdfIntake): void {
  if (!intake.documentIds.length) return
  const copy = { projectId: intake.projectId, documentIds: [...intake.documentIds] }
  if (!listeners.size) {
    waiting = [...waiting, copy].slice(-PDF_INTAKE_WAITING)
    return
  }
  for (const listener of [...listeners]) listener(copy)
}
