/**
 * Issues of a project whose revisions are sheet files (docs/tasks/project-sheets-limits, `SG-14`
 * item 7): the Setup section and the What changed impact read through the project's sheet store,
 * the open tab's or a headless one over the platform's storage (`headlessProjectStore`), never by
 * opening `sf-…` documents in the session (which has none of them) or reading `project.members`
 * (a sheet-file project's drawings are no members).
 *
 * - **Setup:** Auto-setup over the store's view of the sheets the issue brought in, one group for
 *   the project's sheets (`SHEETS_SETUP_NAME`), its rows on the issue's pages; Apply commits it
 *   through the store as one Auto-setup undo step, the steps the store would refuse skipped (L2).
 * - **Impact:** the drawing index of each revised sheet's two revisions (`indexOf` of the exact
 *   revisions' files), for the Levels and grids rows.
 */
import type { PageRef } from '../../persistence/page-ref'
import type { ProjectDocument } from '../../persistence/project-document'
import { isSheetFileDocumentId } from '../../persistence/sheet-file-ref'
import type { DocumentIndex } from '../drawing-index/index-view'
import {
  AUTO_SETUP_LABEL,
  type AutoSetupApplyPlan,
  autoSetupOf,
  loadAutoSetup,
} from '../auto-setup/model'
import type { AutoSetupEnvironment } from '../auto-setup/step'
import { autoSetupIndexOf } from '../auto-setup/store-index'
import type { ProjectSheetStore } from '../store/project-store'
import { type IssueSetupGroup, issueSetupGroup, issueSetupMutation } from './issue-setup'

/** The Setup group of a project's sheets (one for every sheet file the issue brought in). */
export const SHEETS_SETUP_NAME = 'Sheets'

/** The store Setup and the impact read: the open tab's, else one made for the read. */
export interface IssueProjectStore {
  store: ProjectSheetStore
  /** The open tab's: its autosave saves an Apply, and Undo stays on it. */
  open: boolean
}

/** The sheet-file revisions issue `issueId` brought in, as references to their sheets. */
export function issueSheetRefs(
  project: Pick<ProjectDocument, 'sheets'>,
  issueId: string,
): PageRef[] {
  const refs: PageRef[] = []
  for (const sheet of project.sheets ?? [])
    for (const revision of sheet.revisions)
      if (revision.issueId === issueId && isSheetFileDocumentId(revision.documentId))
        refs.push({ sheetId: sheet.id, documentId: revision.documentId, pageId: revision.pageId })
  return refs
}

/**
 * The Setup group of the sheet files issue `issueId` brought in (see the file comment), or null:
 * none, or no row on their pages. Their sheets are loaded first (the view holds their records).
 */
export async function storeIssueSetup(
  store: ProjectSheetStore,
  project: Pick<ProjectDocument, 'sheets'>,
  issueId: string,
  environment: AutoSetupEnvironment = {},
): Promise<IssueSetupGroup | null> {
  const refs = issueSheetRefs(project, issueId)
  if (!refs.length) return null
  await store.ready
  await store.load(refs.map((ref) => ref.sheetId!))
  const document = store.viewOf(refs)
  const index = await autoSetupIndexOf(document, store, null)
  const { capabilities } = store
  const data = await loadAutoSetup(
    document,
    index,
    { ...environment, sheets: () => store },
    { capabilities },
  )
  const setup = autoSetupOf({ document, index, data, capabilities })
  return issueSetupGroup(setup, new Set(refs.map((ref) => ref.pageId)), SHEETS_SETUP_NAME)
}

/** What Apply of the sheets' Setup group came to. */
export type StoreIssueSetupApplied =
  | { status: 'applied'; plan: AutoSetupApplyPlan }
  | { status: 'nothing'; message: string }
  | { status: 'refused'; message: string }

/**
 * Apply of the sheets' Setup group (computed again first): one Auto-setup undo step in `held`'s
 * store, the steps it would refuse skipped (L2); a store made for the read is saved at once.
 */
export async function applyStoreIssueSetup(
  held: IssueProjectStore,
  project: Pick<ProjectDocument, 'sheets'>,
  issueId: string,
  environment: AutoSetupEnvironment = {},
): Promise<StoreIssueSetupApplied> {
  const { store } = held
  const group = await storeIssueSetup(store, project, issueId, environment).catch(() => null)
  const plan = group
    ? issueSetupMutation(group, undefined, {
        check: (before, after) => store.checkView?.(before, after) ?? null,
      })
    : 'Auto-setup has nothing to apply.'
  if (typeof plan === 'string') return { status: 'nothing', message: plan }
  const result = store.run(plan.mutate, { label: AUTO_SETUP_LABEL })
  if (result.status !== 'committed')
    return {
      status: 'refused',
      message:
        result.status === 'rejected'
          ? (result.errors[0] ?? 'Auto-setup could not be applied.')
          : 'Auto-setup could not be applied.',
    }
  if (!held.open) {
    const flushed = await store.flush()
    if (flushed.error || flushed.conflicts.length || flushed.setup === 'conflict')
      return { status: 'refused', message: 'Auto-setup could not be saved to the project.' }
  }
  return { status: 'applied', plan }
}

/**
 * The drawing index of each sheet issue `issueId` revised, at both revisions (the one before and
 * the issue's, each pinned to its own file), for What changed's Levels and grids rows.
 */
export async function issueImpactIndexes(
  store: Pick<ProjectSheetStore, 'ready' | 'indexOf'>,
  project: Pick<ProjectDocument, 'sheets'>,
  issueId: string,
): Promise<DocumentIndex[]> {
  const refs: PageRef[] = []
  for (const sheet of project.sheets ?? [])
    sheet.revisions.forEach((revision, index) => {
      if (revision.issueId !== issueId || !isSheetFileDocumentId(revision.documentId)) return
      const older = sheet.revisions[index - 1]
      // Pinned (no `sheetId`): each names its own revision's file, not the sheet's current one.
      for (const each of older ? [older, revision] : [revision])
        refs.push({ documentId: each.documentId, pageId: each.pageId })
    })
  if (!refs.length) return []
  await store.ready
  return store.indexOf(refs)
}
