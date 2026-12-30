/**
 * The Link tool, following and link previews (moved from `pdf-app.tsx`, P5-d), with the rail's page
 * request. Called where the root declared `usePdfLinks`'s result; the effects keep their order and
 * arrays (effects review §1 (b)). The page request shows its place through the command port's
 * `showPlace` (`latestShowPlace` before).
 */
import { useEffect } from 'react'
import type { LibraryStore } from '../../../../../platform/platform'
import { openProjectSheets } from '../../../../../shell/project-sheets-route'
import { toast } from '../../../../../ui/components/sonner'
import type { PdfRunCommand } from '../../../../inspector/run-command'
import { useAppLinkPreviews } from '../../../../links/preview/use-app-link-previews'
import { linkViewAt } from '../../../../links/targets'
import {
  openLinkUrl,
  type PdfLinkFilesHost,
  type PdfLinkPlace,
  usePdfLinks,
} from '../../../../links/use-pdf-links'
import type { PdfSheetFileSource } from '../../../../project/sheet-file-source'
import type { SheetStore } from '../../../../store/types'
import type { PdfToolHost } from '../../../../tools/host/use-pdf-tool-host'
import type { PageStack } from '../../../../view/page-layout'
import { pdfLiveCameras } from '../../../../workspace/camera-store'
import type { PdfPresentation } from '../../../../workspace/contracts'
import type { PdfToolId } from '../../../actions'
import type { PdfAppProps } from '../../../pdf-app-support/props'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import { resolveRegisterPlace } from '../../../project-places'
import type { SheetStores } from '../../../use-sheet-stores'
import type { PdfAppRuntime } from '../../core'

export interface AppLinksInput {
  /** The rail's page request (`PdfApp`'s prop). */
  pageRequest: PdfAppProps['pageRequest']
  showPlace: (place: PdfLinkPlace) => void
  sheetFiles: PdfSheetFileSource
  sheetStores: SheetStores
  openStoreOf: (id: string) => SheetStore | null
  library: LibraryStore
  currentPageNow: () => string | null
  activeId: string | null
  activePresentation: PdfPresentation | null
  activeStack: PageStack | null
  showPlaceInNewTab: (place: PdfLinkPlace) => boolean
  runFor: (id: string | null | undefined) => PdfRunCommand
  linkFiles: PdfLinkFilesHost | null
  pendingLinkPlace: { current: { regionTool?: boolean } | null }
  startHostedTool: (tool: { id: string }, run?: Omit<PdfOneOffRun, 'tool'>) => unknown
  startTool: (id: PdfToolId, run?: PdfOneOffRun | null) => unknown
  toolHost: PdfToolHost
  cropMarkupId: string | null
}

export function usePdfAppLinks(runtime: PdfAppRuntime, input: AppLinksInput) {
  const {
    pageRequest,
    showPlace,
    sheetFiles,
    sheetStores,
    openStoreOf,
    library,
    currentPageNow,
    activeId,
    activePresentation,
    activeStack,
    showPlaceInNewTab,
    runFor,
    linkFiles,
    pendingLinkPlace,
    startHostedTool,
    startTool,
    toolHost,
    cropMarkupId,
  } = input
  // A sheet picked in the project rail's Files, shown as a followed link's place. A register sheet
  // shows at its current revision, a sheet file in its project's tab.
  useEffect(() => {
    if (!pageRequest) return
    const asked = {
      documentId: pageRequest.documentId,
      pageId: pageRequest.pageId,
      view: null,
    }
    void resolveRegisterPlace(pageRequest, sheetFiles.registerOfDocument).then((place) => {
      if (place.kind === 'project') {
        if (!openProjectSheets(place.target)) runtime.commands.showPlace(asked)
        return
      }
      runtime.commands.showPlace({
        documentId: place.documentId,
        pageId: place.pageId,
        view: null,
      })
    })
  }, [pageRequest])
  const links = usePdfLinks({
    document: (documentId) => sheetStores.viewOf(documentId) ?? null,
    store: (documentId) => openStoreOf(documentId),
    listLibrary: async () =>
      (await library.listLibrary())
        .filter((entry) => entry.kind === 'pdf' && !entry.trashed)
        .map((entry) => ({ id: entry.id, name: entry.name })),
    readStoredPdf: (documentId) => library.readPdf(documentId),
    currentPlace: () => {
      const pageId = currentPageNow()
      if (!activeId || !activePresentation || !pageId) return null
      // The camera as shown: while the view moves it is ahead of the workspace's.
      const camera = pdfLiveCameras.get(activePresentation.id) ?? activePresentation.camera
      const view = activeStack ? linkViewAt(activeStack, pageId, camera) : null
      return { documentId: activeId, pageId, view }
    },
    show: showPlace,
    showInNewTab: showPlaceInNewTab,
    run: (documentId, mutate) => runFor(documentId)(mutate),
    openUrl: openLinkUrl,
    refused: (message) => toast.error(message),
    copyText: (text) =>
      void navigator.clipboard
        .writeText(text)
        .catch(() => toast.error('The link target could not be copied to the clipboard.')),
    files: linkFiles,
    // Draw region in the link dialog (LK9): the Link tool's rectangle is the region. Another
    // document's page shows once its tab is open (`showPlace`): the tool waits for it.
    regionTool: {
      start: () => {
        const pending = pendingLinkPlace.current
        if (pending) pending.regionTool = true
        else startHostedTool(links.tool)
      },
      end: () => startTool('select'),
    },
    notify: (message) => toast.info(message),
  })
  const linksToolChanged = links.toolChanged
  useEffect(() => linksToolChanged(toolHost.toolId), [toolHost.toolId])
  // Link previews: a hovered link's target beside it, pinned previews, View › Link previews; none
  // while a tool or a crop owns the page.
  const linkPreviews = useAppLinkPreviews({
    document: (documentId) => sheetStores.viewOf(documentId) ?? null,
    store: (documentId) => openStoreOf(documentId),
    follow: (documentId, markupId) => links.follow(documentId, markupId),
    allowed: !toolHost.toolId && !cropMarkupId,
  })
  return { links, linkPreviews }
}
