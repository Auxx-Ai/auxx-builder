/**
 * Revisions, changes and versions on a project tab (pdf-app-split.md wave 2), out of `pdf-app.tsx`:
 * the Versions view's revision, Check revision links of the view (LR4), and the Changes tile's rows
 * and `]` / `[` steps. React-free; the revision overlay's React state and the toolbars stay in
 * `use-project-revisions.tsx`.
 */
import { toast } from '../../../../../ui/components/sonner'
import type { PdfBox } from '../../../../../integrations/pdf'
import type { ProjectDocument } from '../../../../../persistence/project-document'
import { changeFrameBox } from '../../../../compare/next-change'
import { currentRevisionPageOf } from '../../../../overlay/revision-overlay'
import { issueOfRevision } from '../../../../revisions/links/dialog-model'
import type { PdfPageViewController } from '../../../../view'
import { changeRegionOrder, stepChangeRow } from '../../../project-changes'
import { projectChangesRowsNow, type ProjectChangesTarget } from '../../../project-changes-panel'
import { type ProjectChangesState, setProjectChangesState } from '../../../project-changes-state'
import type { SheetStores } from '../../../use-sheet-stores'
import type { usePdfProjectIssues } from '../../../../project/issue-wiring'
import type { FeatureInstance } from '../../../../../runtime/feature'
import { definePdfAppFeature, type PdfAppFeatureContext } from '../feature'

/** An earlier page version shown read-only (S4 Versions), as the root holds it. */
export interface VersionView {
  documentId: string
  pageId: string
  /** Framed once it opens (an older issue's change from the Changes tile). */
  frameBox?: PdfBox
}

/** An earlier revision opened in the Versions view on the active tab, else null. */
export function versionOnTabOf(
  versionView: VersionView | null,
  activeId: string | null,
  revisionProject: ProjectDocument | null,
): string | null {
  return versionView &&
    versionView.documentId === activeId &&
    currentRevisionPageOf(revisionProject, versionView.pageId)
    ? versionView.pageId
    : null
}

/** What Check revision links… opens on for page `pageId`: its issue and its sheet. */
export function revisionLinksTargetOf(
  revisionProject: ProjectDocument | null,
  pageId: string | null,
): { issueId: string | null; sheetId: string | null } {
  const sheet = revisionProject?.sheets?.find((each) =>
    each.revisions.some((revision) => revision.pageId === pageId),
  )
  return {
    issueId: revisionProject ? issueOfRevision(revisionProject, pageId) : null,
    sheetId: sheet?.id ?? null,
  }
}

export interface ProjectRevisionsDeps {
  activeId: string | null
  activeProjectTab: ReturnType<SheetStores['projectTab']>
  revisionProject: ProjectDocument | null
  versionOnTab: string | null
  projectChanges: ProjectChangesState
  currentPageNow: () => string | null
  setVersionView: (view: VersionView | null) => void
  activeController: () => Pick<PdfPageViewController, 'fitBox'> | undefined
  /** Declared later in the root: read at call time. */
  goToPage: (pageId: string) => void
  /** Declared earlier in the root (`useProjectSet`). */
  projectIssues: Pick<ReturnType<typeof usePdfProjectIssues>, 'checkRevisionLinks'>
}

function createProjectRevisions({ deps }: PdfAppFeatureContext<ProjectRevisionsDeps>) {
  // The Changes tile's rows on the active project tab.
  const projectChangesRowsOf = () => {
    const { activeProjectTab, currentPageNow, projectChanges } = deps()
    return activeProjectTab
      ? projectChangesRowsNow(
          activeProjectTab.project() ?? null,
          activeProjectTab.store()?.viewOf() ?? null,
          currentPageNow(),
          projectChanges,
        )
      : null
  }
  // A row click frames its region on the tab's page, or opens an older issue's revision in
  // Versions (C8).
  const goToProjectChange = (target: ProjectChangesTarget) => {
    const { activeId: documentId, setVersionView, activeController, goToPage } = deps()
    if (!documentId) return
    const frame = target.boxMm ? changeFrameBox({ keys: [], boxMm: target.boxMm }) : null
    if (!target.current)
      setVersionView({ documentId, pageId: target.pageId, ...(frame && { frameBox: frame }) })
    else if (frame) activeController()?.fitBox(target.pageId, frame)
    else goToPage(target.pageId)
  }
  // Next change / Previous change (the bar's buttons are gone): `]` and `[` step through the
  // Changes tile's region rows in its order, with its dropdown, On page and search, whether the
  // tile is open or not.
  const stepProjectChange = (direction: 1 | -1) => {
    const rows = projectChangesRowsOf()
    const next =
      rows && stepChangeRow(changeRegionOrder(rows), deps().projectChanges.lastKey, direction)
    if (!next) {
      toast.info('No changes are listed for these sheets.')
      return
    }
    setProjectChangesState({ lastKey: next.key })
    goToProjectChange(next)
  }
  // Resolve the page at invocation so Check revision links follows a quietly scrolled sheet.
  const checkRevisionLinksOfView = () => {
    const { versionOnTab, currentPageNow, revisionProject, projectIssues } = deps()
    projectIssues.checkRevisionLinks(
      revisionLinksTargetOf(revisionProject, versionOnTab ?? currentPageNow()),
    )
  }
  return { projectChangesRowsOf, goToProjectChange, stepProjectChange, checkRevisionLinksOfView }
}

export interface ProjectRevisionsApi
  extends FeatureInstance,
    ReturnType<typeof createProjectRevisions> {}

export const projectRevisionsFeature = definePdfAppFeature<
  ProjectRevisionsDeps,
  ProjectRevisionsApi
>('project-revisions', createProjectRevisions)
