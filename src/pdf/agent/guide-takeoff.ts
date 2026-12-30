/**
 * The takeoff a guide read is for: of a named Set or document, else of the open document, through
 * the lent guide source (`src/guides/source.ts`). Kept apart from the Set tools so the PDF document
 * tools' guide block loads none of them.
 */
import type { AgentHostBase } from '../../agent/core/types'
import type { GuideOpenPdf, GuideSource, GuideTakeoff } from '../../guides/source'
import type { PdfAgentHost } from './host'

/** The library id of the open document (a PDF's `documentId`, a design's `designId`), or null. */
export function openGuideDocumentId(host: AgentHostBase | null): string | null {
  if (!host) return null
  try {
    const document = (
      host as unknown as { document?: () => { documentId?: unknown; designId?: unknown } }
    ).document?.()
    const id = host.kind === 'pdf' ? document?.documentId : document?.designId
    return typeof id === 'string' && id ? id : null
  } catch {
    return null
  }
}

/** The open PDF as the guide source reads it (its own phase and state outside a Set). */
export function openGuidePdf(host: AgentHostBase | null): GuideOpenPdf | undefined {
  if (host?.kind !== 'pdf') return undefined
  try {
    const pdfHost = host as PdfAgentHost
    const document = pdfHost.document()
    const projectId = pdfHost.store?.().projectId()
    return {
      documentId: document.documentId,
      name: document.name,
      ...(projectId && { projectId }),
      ...(document.phase && { phase: document.phase }),
      ...(document.records.guides && { state: document.records.guides }),
    }
  } catch {
    return undefined
  }
}

/** The takeoff a call reads: of `setId`, of `documentId`, else of the open document; or null. */
export async function guideTakeoffFor(
  source: GuideSource | null,
  host: AgentHostBase | null,
  input: { documentId?: string; setId?: string } = {},
): Promise<GuideTakeoff | null> {
  const open = openGuidePdf(host)
  const documentId = input.documentId ?? openGuideDocumentId(host)
  if (source)
    return source
      .takeoffOf({ ...(input.setId && { setId: input.setId }), documentId, open })
      .catch(() => null)
  // No source (tests, a target without the library): the open PDF's own phase and state.
  if (open && (!documentId || documentId === open.documentId))
    return {
      owner: { kind: 'pdf', id: open.documentId, name: open.name },
      documentId: open.documentId,
      ...(open.phase && { phase: open.phase }),
      phaseFrom: open.phase ? 'pdf' : null,
      ...(open.state && { state: open.state }),
      setDisciplines: [],
    }
  return null
}
