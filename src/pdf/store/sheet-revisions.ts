/**
 * A sheet's revisions as pages: every register revision of one sheet, oldest first, as a page entry
 * to draw (size, rotation, the sheet number as label), with its issue and the transform from its
 * page onto the current revision's, composed along the register's revision alignments
 * (`revisionChain`). Pure, and cheap at 2,000 sheets: labels and sizes come from the register and
 * the stored page sizes, no sheet file is opened.
 *
 * What Compare, Overlay, the Versions view and a later revision stack read of a sheet's history
 * (`SheetStore.sheetRevisions`). To draw a revision use `contentRef` with the store's `contentOf` /
 * `openContent`: `ref` (with `sheetId`) follows the sheet to its current revision, as every stored
 * reference does (SH8), while `contentRef` names that revision's page itself.
 *
 * A spec section is one sheet whose file holds every page of the section: its entries are the
 * revisions' first pages (the revision's own page). Page k of a revision is `sectionPageOf` of it.
 */
import type { PageRef } from '../../persistence/page-ref'
import { type ProjectSheet, revisionLabel } from '../../persistence/project-register'
import { composeSimilarity, DEFAULT_PAGE_ALIGNMENT } from '../compare/alignment'
import type { PdfPage, PdfPageIssue } from '../model/document'
import type { PdfSimilarityTransform } from '../model/page-alignment'
import { revisionChain } from '../revisions/chain'
import { type ProjectRegister, pageInfoOf, pageIssueOf, registerPageEntry } from './project-pages'
import type { SheetPageInfoSource } from './project-types'

/** One revision of a sheet, renderable as a page. Oldest first; the current one last. */
export interface SheetRevisionPage {
  sheetId: string
  /** 0 = the first revision. */
  index: number
  current: boolean
  /** The store's reference (with `sheetId`: it follows the sheet to its current revision). */
  ref: PageRef
  /** The reference that names this revision's page itself (what `contentOf` draws it from). */
  contentRef: PageRef
  /** The register revision's page. */
  documentId: string
  pageId: string
  /** "A-201 Rev 3" (as `revisionsOf` labels it). */
  label: string
  /** The issue it came with. */
  issue?: PdfPageIssue
  /** A page entry to draw (`registerPageEntry`: id = `pageId`, size, rotation, label), sourceIndex 0. */
  page: PdfPage
  /**
   * This revision's page mm → the current revision's page mm, composed along the chain's stored
   * alignments; null when a link is missing or failed. The current revision's is the identity.
   */
  toCurrent: PdfSimilarityTransform | null
}

/** The revisions of `sheetId` as pages (see the file comment); empty for a sheet not in `register`. */
export function sheetRevisionPages(
  register: ProjectRegister,
  sheetId: string,
  pageInfo: SheetPageInfoSource,
): SheetRevisionPage[] {
  const sheet = register.sheet(sheetId)
  if (!sheet) return []
  return register.revisions(sheetId).map((page) => {
    const issue = pageIssueOf(register, page.revision)
    const chain = revisionChain(sheet, page.revision.pageId)
    return {
      sheetId,
      index: page.revisionIndex,
      current: page.current,
      ref: page.ref,
      contentRef: { documentId: page.revision.documentId, pageId: page.revision.pageId },
      documentId: page.revision.documentId,
      pageId: page.revision.pageId,
      label: `${sheet.number} ${revisionLabel(sheet, page.revisionIndex)}`,
      ...(issue ? { issue } : {}),
      page: registerPageEntry(register, page, pageInfoOf(pageInfo, page)),
      toCurrent:
        chain.kind === 'current'
          ? DEFAULT_PAGE_ALIGNMENT
          : chain.kind === 'mapped'
            ? chain.transform
            : null,
    }
  })
}

/**
 * Revision `olderPageId`'s page mm → revision `newerPageId`'s of the same sheet, composed along the
 * stored alignments between them (the identity for the same revision); null when the pages are not
 * an older and a newer revision of `sheet`, or a link between them is missing or failed.
 */
export function revisionTransformBetween(
  sheet: Pick<ProjectSheet, 'revisions'>,
  olderPageId: string,
  newerPageId: string,
): PdfSimilarityTransform | null {
  const from = sheet.revisions.findIndex((revision) => revision.pageId === olderPageId)
  const to = sheet.revisions.findIndex((revision) => revision.pageId === newerPageId)
  if (from < 0 || to < from) return null
  let transform: PdfSimilarityTransform = DEFAULT_PAGE_ALIGNMENT
  for (let k = from + 1; k <= to; k++) {
    const alignment = sheet.revisions[k].alignment
    if (
      !alignment ||
      alignment.fromRevision !== sheet.revisions[k - 1].pageId ||
      alignment.confidence === 'failed'
    )
      return null
    transform = composeSimilarity(transform, alignment.transform)
  }
  return transform
}
