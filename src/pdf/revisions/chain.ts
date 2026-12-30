/**
 * Revision alignments on the register (project schema 24): one record per revision
 * (`ProjectSheetRevision.alignment`, from the revision before it), chained across revisions with
 * `composeSimilarity`, and the edits that write them (the automatic one at intake, a confirmation
 * from the Align pages dialog). Pure.
 *
 * A markup drawn on revision `i` shows on the current revision `n` through the composition of the
 * records of revisions `i + 1` to `n` (`revisionChain`). The chain stops at a revision with no
 * record (not aligned yet: `pending`), with a record from another revision than the one before it
 * (the register was edited since: `pending`), or with a `failed` one: the markup stays on its own
 * revision, flagged, until a person confirms the alignment.
 */
import { reviseProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import type {
  ProjectSheet,
  RevisionAlignment,
  RevisionAlignmentConfidence,
} from '../../persistence/project-register'
import { composeSimilarity, DEFAULT_PAGE_ALIGNMENT, fitSimilarity } from '../compare/alignment'
import type { PdfAlignmentPointPair, PdfSimilarityTransform } from '../model/page-alignment'

/** Where a record of an earlier revision shows (see the file comment). */
export type RevisionChain =
  /** The page is the sheet's current revision: nothing to map. */
  | { kind: 'current' }
  /** Mapped onto the current revision through `transform`; `confidence` the weakest link's. */
  | {
      kind: 'mapped'
      transform: PdfSimilarityTransform
      confidence: Exclude<RevisionAlignmentConfidence, 'failed'>
    }
  /**
   * Stays on its page: the alignment of revision `at` (a page id) failed or is missing (`pending`).
   */
  | { kind: 'stays'; reason: 'failed' | 'pending'; at: string }
  /** The page is not a revision of the sheet. */
  | { kind: 'unknown' }

const RANK: Readonly<Record<Exclude<RevisionAlignmentConfidence, 'failed'>, number>> = {
  confirmed: 0,
  'auto-good': 1,
  'auto-poor': 2,
}

/** How a record on `pageId` (a revision of `sheet`) shows on the current revision. */
export function revisionChain(
  sheet: Pick<ProjectSheet, 'revisions'>,
  pageId: string,
): RevisionChain {
  const at = sheet.revisions.findIndex((revision) => revision.pageId === pageId)
  if (at < 0) return { kind: 'unknown' }
  if (at === sheet.revisions.length - 1) return { kind: 'current' }
  let transform: PdfSimilarityTransform = DEFAULT_PAGE_ALIGNMENT
  let confidence: Exclude<RevisionAlignmentConfidence, 'failed'> = 'confirmed'
  for (let k = at + 1; k < sheet.revisions.length; k++) {
    const revision = sheet.revisions[k]
    const alignment = revision.alignment
    if (!alignment || alignment.fromRevision !== sheet.revisions[k - 1].pageId)
      return { kind: 'stays', reason: 'pending', at: revision.pageId }
    if (alignment.confidence === 'failed')
      return { kind: 'stays', reason: 'failed', at: revision.pageId }
    transform = composeSimilarity(transform, alignment.transform)
    if (RANK[alignment.confidence] > RANK[confidence]) confidence = alignment.confidence
  }
  return { kind: 'mapped', transform, confidence }
}

/** A key that changes whenever any chain of the sheet does (to memoize mapped records). */
export const revisionChainKey = (sheet: Pick<ProjectSheet, 'revisions'>): string =>
  sheet.revisions
    .map((revision) => {
      const a = revision.alignment
      if (!a) return revision.pageId
      const t = a.transform
      return `${revision.pageId}<${a.fromRevision}:${a.confidence}:${t.scale}:${t.rotationDeg}:${t.translateMm.x}:${t.translateMm.y}`
    })
    .join('|')

/** The refusals of the alignment edits. */
export const REVISION_ALIGNMENT_REFUSALS = Object.freeze({
  noSheet: 'This sheet is no longer in the register.',
  noRevision: 'This revision is no longer in the register.',
  first: 'The first revision of a sheet has no revision before it to align with.',
})

/**
 * `project` with `alignment` (from the revision before it) on revision `pageId` of sheet
 * `sheetId`, or a refusal. A new project document; the same one when nothing changes.
 */
export function withRevisionAlignment(
  project: ProjectDocument,
  sheetId: string,
  pageId: string,
  alignment: Omit<RevisionAlignment, 'fromRevision'>,
): ProjectDocument | string {
  const sheet = project.sheets?.find((each) => each.id === sheetId)
  if (!sheet) return REVISION_ALIGNMENT_REFUSALS.noSheet
  const at = sheet.revisions.findIndex((revision) => revision.pageId === pageId)
  if (at < 0) return REVISION_ALIGNMENT_REFUSALS.noRevision
  if (at === 0) return REVISION_ALIGNMENT_REFUSALS.first
  const record: RevisionAlignment = { fromRevision: sheet.revisions[at - 1].pageId, ...alignment }
  if (JSON.stringify(sheet.revisions[at].alignment) === JSON.stringify(record)) return project
  return reviseProjectDocument(project, (draft) => {
    const target = draft.sheets!.find((each) => each.id === sheetId)!
    target.revisions[at] = { ...target.revisions[at], alignment: record }
  })
}

/**
 * `project` with revision `pageId`'s alignment confirmed from point pairs picked in the Align pages
 * dialog (earlier revision → this one, page mm): fitted by least squares (`fitSimilarity`),
 * `method: 'points'`, `confidence: 'confirmed'`, `confirmedBy` the person. A refusal when the
 * points do not fix a transform or the revision is gone.
 */
export function confirmRevisionAlignment(
  project: ProjectDocument,
  input: {
    sheetId: string
    pageId: string
    pairs: readonly PdfAlignmentPointPair[]
    by: string
  },
): ProjectDocument | string {
  const fit = fitSimilarity(input.pairs)
  if (!fit.ok) return fit.error
  const by = input.by.trim()
  return withRevisionAlignment(project, input.sheetId, input.pageId, {
    transform: {
      scale: fit.transform.scale,
      rotationDeg: fit.transform.rotationDeg,
      translateMm: { ...fit.transform.translateMm },
    },
    method: 'points',
    residualMm: fit.residualMm,
    confidence: 'confirmed',
    ...(by ? { confirmedBy: by.slice(0, 500) } : {}),
    points: input.pairs.map((pair) => ({ older: { ...pair.older }, newer: { ...pair.newer } })),
  })
}
