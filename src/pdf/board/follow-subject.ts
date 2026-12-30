/**
 * Board subjects follow the current revision at read time (project-sheets-limits README): a board's
 * subject (a zone, an element, a level's or region's page) keeps the document it was made on, and
 * every read of it goes to the current revision of the sheet that document is a revision of,
 * through the register of the project it belongs to (`readRegister`, as Pin and Follow read it for
 * clips). Nothing saved changes. Outside a project, or for a page of no sheet, the subject's own
 * document is read.
 */
import { zoneGivesChoice } from '../takeoff/zone-choices'
import { followDocument, followPage } from '../../persistence/page-ref-resolve'
import type { PdfDocument } from '../model/document'
import type { ClipRegisterRead } from './clip-versions'

/** The document a subject's `documentId` is read from now (`followDocument`). */
export async function followedDocumentId(
  documentId: string,
  readRegister?: ClipRegisterRead,
): Promise<string> {
  if (!readRegister) return documentId
  const register = await readRegister(documentId).catch(() => null)
  return followDocument(documentId, register ?? undefined)
}

/** The page a subject's `documentId` and `pageId` are read from now (`followPage`). */
export async function followedPage(
  documentId: string,
  pageId: string,
  readRegister?: ClipRegisterRead,
): Promise<{ documentId: string; pageId: string }> {
  if (!readRegister) return { documentId, pageId }
  const register = await readRegister(documentId).catch(() => null)
  const followed = followPage(documentId, pageId, register ?? undefined)
  return { documentId: followed.documentId, pageId: followed.pageId }
}

/**
 * The PDF a subject's `documentId` is read from now, read: the followed document when it can be
 * read and `holds` it what the read is after (zones carried over by alignment), else the document
 * as named (before alignment the records are still on its pages). Null when neither can be read.
 */
export async function readFollowedDocument<T>(
  documentId: string,
  readDocument: (documentId: string) => Promise<T | null>,
  readRegister?: ClipRegisterRead,
  holds: (document: T) => boolean = () => true,
): Promise<{ document: T; documentId: string } | null> {
  const followed = await followedDocumentId(documentId, readRegister)
  if (followed !== documentId) {
    const document = await readDocument(followed).catch(() => null)
    if (document && holds(document)) return { document, documentId: followed }
  }
  const document = await readDocument(documentId).catch(() => null)
  return document ? { document, documentId } : null
}

/**
 * Whether `document` has zone `zoneId` (absent: any zone) giving choice field `zoneSetId` (absent:
 * any).
 */
export function holdsZone(
  document: Pick<PdfDocument, 'records'>,
  zone: { zoneId?: string; zoneSetId?: string } = {},
): boolean {
  return document.records.markups.some(
    (markup) =>
      markup.kind === 'zone' &&
      (zone.zoneId === undefined || markup.id === zone.zoneId) &&
      (zone.zoneSetId === undefined || zoneGivesChoice(markup, zone.zoneSetId)),
  )
}
