/**
 * Asking the PDF app to open **Split by discipline** on a PDF: the Set panel's and Project Home's
 * member menu, Auto-setup's row and the intake toast all ask here; the PDF app's host
 * (`VolumeSplitHost`, `src/pdf/volume-split/host.tsx`) shows the dialog. A request made while no
 * PDF app listens (Project Home in the design app or the Estimator, before the PDF app opens the
 * document) waits here and is taken by the host when it mounts. Kind-neutral and design-free.
 */

export interface VolumeSplitRequest {
  /** The volume's PDF document. */
  documentId: string
  /** The project holding it (its home); absent: the host finds the document's home project. */
  projectId?: string
}

type Listener = (request: VolumeSplitRequest) => void

const listeners = new Set<Listener>()
let pending: VolumeSplitRequest | null = null

/**
 * The PDF app's host listens while it is mounted; returns the unlisten. A request made before it
 * listened is handed to it at once.
 */
export function onVolumeSplitRequest(listener: Listener): () => void {
  listeners.add(listener)
  if (pending) {
    const waiting = pending
    pending = null
    listener(waiting)
  }
  return () => listeners.delete(listener)
}

/**
 * Asks the PDF app to open Split by discipline on `request.documentId`; true when a host took it,
 * false when it waits for the PDF app (the caller opens the document in the PDF app then).
 */
export function requestVolumeSplit(request: VolumeSplitRequest): boolean {
  if (!listeners.size) {
    pending = { ...request }
    return false
  }
  pending = null
  for (const listener of [...listeners]) listener(request)
  return true
}
