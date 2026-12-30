/**
 * The project's timeline on Home (project Home): one read-only list, newest first, built from the
 * records there today, nothing moved. Drawing issues (`ProjectDocument.issues`) with the register's
 * sheet revisions they brought, sheet revisions that came with no issue, and the estimates' saved
 * revisions (library entries with `revisionOf`, ES-5) with the issues their `SourceRevision`s
 * priced. A row per issue says which bids have priced it and which have not: a bid has priced an
 * issue when its working estimate or one of its saved revisions prices one of the issue's PDFs, or
 * (a project with a register) one of the sheet revisions that came with the issue
 * (`SourceRevision.sheets`, `pricedSheetKey`). Since estimate schema 15 a bid saves the page of
 * each sheet revision it priced, so an issue is matched by `sheet@pageId` over every revision of
 * the register, whether or not it is still current. An entry written before 15 has no page and is
 * read as before: the sheet's current revision. Pure.
 *
 * Not listed (left): PDF slip sheets (`pageVersions`) are not listed: they live in each PDF
 * document's body, which Home does not read.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { revisionLabel } from '../../persistence/project-register'

/** A bid of the project: an estimate member and the PDFs it (or a saved revision of it) priced. */
export interface TimelineBid {
  id: string
  name: string
  /**
   * The PDF documents its working copy and its saved revisions price (`SourceRevision`s), and the
   * register sheets they read (`pricedSheetKey`).
   */
  priced: ReadonlySet<string>
}

/**
 * The key of register sheet `sheetId` among a bid's priced documents: at the revision whose page is
 * `pageId`, or without a page (an entry saved before estimate schema 15) the sheet's current
 * revision.
 */
export const pricedSheetKey = (sheetId: string, pageId?: string): string =>
  pageId ? `sheet:${sheetId}@${pageId}` : `sheet:${sheetId}`

/** A saved revision of one of the project's estimates. */
export interface TimelineEstimateRevision {
  id: string
  /** The estimate it is a revision of. */
  of: string
  ofName: string
  number: number
  label?: string
  /** ISO 8601. */
  savedAt?: string
  priced: ReadonlySet<string>
}

export type TimelineRow =
  | {
      kind: 'issue'
      id: string
      at: string
      title: string
      /** How many sheet revisions came with it. */
      revisions: number
      documents: number
      /** The bids that have priced it, and those that have not (empty without bids). */
      pricedIn: string[]
      notPricedIn: string[]
    }
  | { kind: 'sheet'; id: string; at: string; title: string }
  | {
      kind: 'estimate'
      id: string
      at: string
      title: string
      /** The estimate the revision is of (opened from the row). */
      estimateId: string
      /** The issues it priced, by name. */
      issues: string[]
    }

const touches = (priced: ReadonlySet<string>, documentIds: readonly string[]) =>
  documentIds.some((id) => priced.has(id))

/** The project's timeline, newest first; a row without a date is left out. */
export function projectTimeline(
  project: Pick<ProjectDocument, 'issues' | 'sheets'>,
  bids: readonly TimelineBid[],
  revisions: readonly TimelineEstimateRevision[],
): TimelineRow[] {
  const issues = project.issues ?? []
  const rows: TimelineRow[] = []
  const perIssue = new Map<string, number>()
  // Every sheet revision an issue brought, by its page (`sheet@pageId`), current or not. SG-11's
  // key without a page stands for the sheet's current revision: entries saved before estimate
  // schema 15 match the issue that brought it.
  const sheetsOf = new Map<string, string[]>()
  const add = (issueId: string, key: string) =>
    sheetsOf.set(issueId, [...(sheetsOf.get(issueId) ?? []), key])
  for (const sheet of project.sheets ?? []) {
    for (const revision of sheet.revisions)
      if (revision.issueId && revision.pageId)
        add(revision.issueId, pricedSheetKey(sheet.id, revision.pageId))
    const issueId = sheet.revisions[sheet.revisions.length - 1]?.issueId
    if (issueId) add(issueId, pricedSheetKey(sheet.id))
  }
  const keysOf = (issue: (typeof issues)[number]) => [
    ...issue.documentIds,
    ...(sheetsOf.get(issue.id) ?? []),
  ]
  for (const sheet of project.sheets ?? [])
    sheet.revisions.forEach((revision, index) => {
      if (revision.issueId) {
        perIssue.set(revision.issueId, (perIssue.get(revision.issueId) ?? 0) + 1)
        return
      }
      // The first carrier is the sheet itself, not a revision of it.
      if (index === 0 || !revision.date) return
      rows.push({
        kind: 'sheet',
        id: `${sheet.id}:${index}`,
        at: revision.date,
        title: `${sheet.number}${sheet.title ? ` ${sheet.title}` : ''}: ${revisionLabel(sheet, index)}`,
      })
    })
  for (const issue of issues) {
    const keys = keysOf(issue)
    const pricedIn = bids.filter((bid) => touches(bid.priced, keys))
    rows.push({
      kind: 'issue',
      id: issue.id,
      at: issue.date,
      title: issue.name,
      revisions: perIssue.get(issue.id) ?? 0,
      documents: issue.documentIds.length,
      pricedIn: pricedIn.map((bid) => bid.name),
      notPricedIn: bids.filter((bid) => !pricedIn.includes(bid)).map((bid) => bid.name),
    })
  }
  for (const revision of revisions) {
    if (!revision.savedAt) continue
    rows.push({
      kind: 'estimate',
      id: revision.id,
      at: revision.savedAt,
      title: `${revision.ofName}: revision ${revision.number}${revision.label ? ` (${revision.label})` : ''}`,
      estimateId: revision.of,
      issues: issues
        .filter((issue) => touches(revision.priced, keysOf(issue)))
        .map((issue) => issue.name),
    })
  }
  // Newest first; on a tie an issue comes first.
  const order = { issue: 0, sheet: 1, estimate: 2 } as const
  return rows
    .filter((row) => row.at)
    .sort((a, b) => b.at.localeCompare(a.at) || order[a.kind] - order[b.kind])
}

/**
 * The PDF documents an estimate body prices: its revision's `SourceRevision`s (`revision.
 * sourceRevisions[].documentId`), and the register sheets a project's read (`sheets[].sheetId`
 * with the page of the revision priced, `pageId` since estimate schema 15, as `pricedSheetKey`s),
 * read without the Estimator's types (`nothing-imports-estimator`).
 */
export function pricedDocuments(body: unknown): string[] {
  const revision = (body as { revision?: { sourceRevisions?: unknown } } | null)?.revision
  const sources = Array.isArray(revision?.sourceRevisions) ? revision.sourceRevisions : []
  return sources.flatMap((source: unknown) => {
    const { documentId: id, sheets } =
      (source as { documentId?: unknown; sheets?: unknown } | null) ?? {}
    const sheetKeys = Array.isArray(sheets)
      ? sheets.flatMap((sheet: unknown) => {
          const { sheetId, pageId } =
            (sheet as { sheetId?: unknown; pageId?: unknown } | null) ?? {}
          if (typeof sheetId !== 'string' || !sheetId) return []
          return [
            pricedSheetKey(sheetId, typeof pageId === 'string' && pageId ? pageId : undefined),
          ]
        })
      : []
    return [...(typeof id === 'string' && id ? [id] : []), ...sheetKeys]
  })
}
