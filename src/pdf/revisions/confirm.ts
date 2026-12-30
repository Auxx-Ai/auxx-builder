/**
 * Confirming a revision alignment by hand (step 5): the existing 3-point Align pages dialog
 * (`PdfAlignPagesDialog` with `pick`) on the two revisions, its picks fitted and written to the
 * register as a `confirmed` record (`confirmRevisionAlignment`). The UI opens it from a flagged
 * markup (`revisionFlagsOf(view)`: `stays`, `poor`) and passes the project view as the dialog's
 * document, which holds the earlier revision as a page version while markups stay on it.
 */
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheet } from '../../persistence/project-register'
import { alignmentResidual, fitSimilarity } from '../compare/alignment'
import type { PdfAlignPick } from '../compare/align-pages-dialog'
import type { PdfAlignPagesRequest } from '../compare/align-pages-model'
import { residualIsLarge, residualText } from '../compare/align-pages-model'
import type { PdfAlignmentPointPair } from '../model/page-alignment'
import { confirmRevisionAlignment } from './chain'

/**
 * The dialog's pair for revision `pageId` of `sheet` (a later revision): the revision before it
 * on the left, it on the right, both pages of the project view `viewDocumentId`. Null for a first
 * revision or a page not of the sheet.
 */
export function revisionAlignRequest(
  sheet: Pick<ProjectSheet, 'revisions'>,
  pageId: string,
  viewDocumentId: string,
): PdfAlignPagesRequest | null {
  const at = sheet.revisions.findIndex((revision) => revision.pageId === pageId)
  if (at < 1) return null
  return {
    older: { documentId: viewDocumentId, pageId: sheet.revisions[at - 1].pageId },
    newer: { documentId: viewDocumentId, pageId },
  }
}

/** What confirming needs from the app. */
export interface RevisionAlignmentPickInput {
  sheetId: string
  /** The sheet's number, for the texts. */
  number: string
  /** The later revision whose alignment is confirmed. */
  pageId: string
  /** The person's author name (`confirmedBy`). */
  by: string
  /** One step of the project's history (the shared `SetEditor`). */
  editProject(
    label: string,
    change: (project: ProjectDocument) => ProjectDocument | string,
  ): Promise<{ ok: true } | { ok: false; reason: string }>
  onConfirmed?(): void
}

/** The Align pages dialog's `pick` that confirms the alignment of a revision (see the file comment). */
export function revisionAlignmentPick(input: RevisionAlignmentPickInput): PdfAlignPick {
  return {
    title: `Align ${input.number} with its earlier revision`,
    description:
      'Pick three matching points on the earlier and the new revision. The markups drawn on the earlier revision then follow the sheet.',
    olderTitle: 'Earlier revision',
    newerTitle: 'New revision',
    submitLabel: 'Confirm alignment',
    count: PDF_COMPARE.alignPoints,
    result(pairs: readonly PdfAlignmentPointPair[]) {
      const fit = fitSimilarity(pairs)
      if (!fit.ok) return { text: fit.error, error: true }
      const residual = alignmentResidual(fit.transform, pairs)
      return {
        text: `${residualText(residual)}${residualIsLarge(residual) ? ': check the points' : ''}`,
      }
    },
    async save(pairs: readonly PdfAlignmentPointPair[]) {
      const outcome = await input.editProject(`Align ${input.number}`, (project) =>
        confirmRevisionAlignment(project, {
          sheetId: input.sheetId,
          pageId: input.pageId,
          pairs,
          by: input.by,
        }),
      )
      if (!outcome.ok) return outcome.reason
      input.onConfirmed?.()
      return null
    },
  }
}
