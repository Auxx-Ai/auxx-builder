/**
 * The **Setup** section of What changed in <issue>: Auto-setup's rows for the pages an issue
 * brought in, per PDF: the **update** rows (what Auto-setup made there reads otherwise now, a
 * carried calibration among them, its mark re-keyed to the new page) and the new **add** rows.
 * Replace, choose and skipped rows, and document-wide rows (the Sheets bookmark branch), stay in
 * the PDF's own Auto-setup popover. Applied with Auto-setup's own mutation (`autoSetupMutation`
 * with `only`), one undo step per PDF labelled `AUTO_SETUP_LABEL`. Pure.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import {
  type AutoSetup,
  type AutoSetupApplyOptions,
  autoSetupMutation,
  type AutoSetupApplyPlan,
} from '../auto-setup/model'
import type { AutoSetupRow } from '../auto-setup/step'

/** The pages issue `issueId` brought in (each sheet revision recorded with it), by PDF. */
export function issueSetupPages(
  project: Pick<ProjectDocument, 'sheets'>,
  issueId: string,
): Map<string, Set<string>> {
  const pages = new Map<string, Set<string>>()
  for (const sheet of project.sheets ?? [])
    for (const revision of sheet.revisions) {
      if (revision.issueId !== issueId) continue
      let set = pages.get(revision.documentId)
      if (!set) pages.set(revision.documentId, (set = new Set()))
      set.add(revision.pageId)
    }
  return pages
}

/** A row of the Setup section is an update or an add on one of `pageIds`. */
const isIssueSetupRow = (row: AutoSetupRow, pageIds: ReadonlySet<string>): boolean =>
  (row.kind === 'update' || row.kind === 'add') && !!row.pageId && pageIds.has(row.pageId)

/** One PDF's part of the Setup section. */
export interface IssueSetupGroup {
  documentId: string
  /** The PDF's name ("A-Arch.pdf"). */
  name: string
  /** Its rows on the issue's pages, in Auto-setup's order (step, then the step's order). */
  rows: readonly AutoSetupRow[]
  /** The Auto-setup the rows come from (Apply reads its basis). */
  setup: AutoSetup
}

/** The Setup group of `setup` for the issue's `pageIds` of its PDF, or null with no row. */
export function issueSetupGroup(
  setup: AutoSetup,
  pageIds: ReadonlySet<string>,
  name: string,
): IssueSetupGroup | null {
  const rows = setup.steps.flatMap((step) =>
    step.rows.filter((row) => isIssueSetupRow(row, pageIds)),
  )
  return rows.length ? { documentId: setup.documentId, name, rows, setup } : null
}

/**
 * Apply of one PDF's group: Auto-setup's mutation of exactly `rowIds` (default every row of the
 * group), or the reason it cannot. A row id that the group no longer holds is refused. `options`:
 * Auto-setup's (`check`, the store's refusals at commit, L2).
 */
export function issueSetupMutation(
  group: IssueSetupGroup,
  rowIds: readonly string[] = group.rows.map((row) => row.id),
  options: AutoSetupApplyOptions = {},
): AutoSetupApplyPlan | string {
  const held = new Set(group.rows.map((row) => row.id))
  const only = rowIds.filter((id) => held.has(id))
  if (!only.length) return 'Auto-setup has nothing to apply.'
  return autoSetupMutation(group.setup, { only }, options)
}

/** A row's line in the section: "Page scale · A-101: 1/8″ = 1′-0″ (was 1/4″ = 1′-0″)". */
export function issueSetupRowText(row: AutoSetupRow, stepName: string): string {
  const now = row.suggestion ?? ''
  return row.kind === 'update' && row.current
    ? `${stepName}: ${now} (was ${row.current})`
    : `${stepName}: ${now}`
}
