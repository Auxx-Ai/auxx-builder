import type { PdfCamera } from './contracts'
import { pdfWorkspaceReducer, type PdfPresentationPatch, type PdfWorkspace } from './state'

/** A semantic view transition, with its camera already included when consumers are notified. */
export function pdfWorkspaceViewChange(
  state: PdfWorkspace,
  presentationId: string,
  { camera, ...patch }: PdfPresentationPatch & { camera?: PdfCamera },
): PdfWorkspace {
  const next = camera
    ? pdfWorkspaceReducer(state, { type: 'camera', presentationId, camera })
    : state
  return pdfWorkspaceReducer(next, { type: 'presentation', presentationId, patch })
}
