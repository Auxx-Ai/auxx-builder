/**
 * Project sheets requests (`PS-7` wiring), moved out of `pdf-app.tsx` as they were: an
 * `openProjectSheets` request (the Sheets grid, the Drawing register's Open revision) shows its
 * filter and scrolls its tab to the sheet; asked at once for the route's own project tab (the
 * request came with the navigation) and on each later request while the app is shown.
 *
 * Several Sheets tabs: a request goes to the tab it names, else to the project's last active Sheets
 * tab, else its first open one; one asking for a new tab opens it first, a copy of the active tab
 * when that is the project's (STB3), and is taken once it is open.
 *
 * Both effects keep their dependency arrays (deps kept as in pdf-app.tsx). The request listener
 * subscribes on `[shownKey, session]` and takes each request with the latest render's `input`
 * (latent bug 3 of the effects review: it kept the subscribing render's `showPlace`,
 * `projectIssues`, `updateFrame` and `sidebarSections`).
 */
import { useEffect, useRef } from 'react'
import {
  onProjectSheetsRequest,
  projectOfSheetsTab,
  registerProjectSheetsLastActive,
  takeNewProjectSheetsTabs,
  takeOpenProjectSheetsRequests,
} from '../../../../../shell/project-sheets-route'
import type { PdfLinkPlace } from '../../../../links/use-pdf-links'
import { requestSheetsSection } from '../../../../panel/sheets-section/reveal'
import type { usePdfSidebarSectionsState } from '../../../../panel/sidebar-sections'
import type { usePdfProjectIssues } from '../../../../project/issue-wiring'
import type { PdfSession } from '../../../../session/pdf-session'
import type { usePdfWorkspace } from '../../../../workspace/use-pdf-workspace'
import type { PdfAppFramePreferences } from '../../../preferences'
import type { SheetStores } from '../../../use-sheet-stores'

export interface ProjectSheetsRequestsInput {
  activeId: string | null
  sheetStores: SheetStores
  shownIds: readonly string[]
  shownKey: string
  session: PdfSession | null
  operations: ReturnType<typeof usePdfWorkspace>['operations']
  /** Declared later in the root: a getter. */
  readonly projectIssues: Pick<ReturnType<typeof usePdfProjectIssues>, 'checkRevisionLinksOf'>
  sidebarSections: Pick<ReturnType<typeof usePdfSidebarSectionsState>, 'reveals'>
  updateFrame: (patch: Partial<PdfAppFramePreferences>) => void
  showPlace: (place: PdfLinkPlace) => void
}

export function useProjectSheetsRequests(input: ProjectSheetsRequestsInput): void {
  const { activeId, sheetStores, shownKey, session } = input
  const latestActiveId = useRef(activeId)
  latestActiveId.current = activeId
  const latest = useRef(input)
  latest.current = input
  // Deps kept as in pdf-app.tsx.
  useEffect(
    () =>
      registerProjectSheetsLastActive((projectId) => sheetStores.projectTabs.lastActive(projectId)),
    [sheetStores.projectTabs],
  )
  // Deps kept as in pdf-app.tsx; a request is taken with the latest render's input.
  useEffect(() => {
    const take = () => {
      const { shownIds, operations, sidebarSections, updateFrame, showPlace } = latest.current
      for (const asked of takeNewProjectSheetsTabs()) {
        if (shownIds.includes(asked.tabId)) continue
        const source = latestActiveId.current
        if (
          !source ||
          projectOfSheetsTab(source) !== asked.projectId ||
          !sheetStores.projectTab(source) ||
          !sheetStores.projectTabs.fork(source, asked.tabId)
        )
          sheetStores.openProjectTab(asked.tabId)
        operations.openDocument(
          asked.tabId,
          asked.newTab === 'tile' ? { newTile: true } : { newTab: true },
        )
      }
      const open = shownIds.filter((id) => projectOfSheetsTab(id))
      for (const { tabId: id, request } of takeOpenProjectSheetsRequests(open, (projectId) =>
        sheetStores.projectTabs.lastActive(projectId),
      )) {
        const tab = sheetStores.projectTab(id)
        if (!tab) continue
        // LR4: Check revision links… asked from Project › Levels and grids.
        if (request.revisionLinks)
          latest.current.projectIssues.checkRevisionLinksOf(request.projectId, {
            issueId: request.revisionLinks.issueId,
            tab: 'levels',
          })
        // The tab opens with the Sheets section open; not while the sheet bar stands in for a
        // hidden section. An ask left waiting would show it later, whenever the panel is next
        // drawn.
        if (sidebarSections.reveals('pages')) {
          updateFrame({ leftOpen: true })
          requestSheetsSection()
        }
        void tab.applyRequest(request).then((pageId) => {
          if (!pageId) return
          // SG6: the framing asked for, on the page it was asked on.
          const frame =
            request.frame && (!request.revisionPageId || request.revisionPageId === pageId)
              ? request.frame
              : null
          showPlace({
            documentId: tab.documentId,
            pageId,
            view: frame?.view ?? null,
            ...(frame?.region && { region: frame.region }),
          })
        })
      }
    }
    take()
    return onProjectSheetsRequest(() => queueMicrotask(take))
  }, [shownKey, session])
}
