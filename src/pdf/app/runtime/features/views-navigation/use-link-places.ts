/**
 * Links and place routing (moved from `pdf-app.tsx`, P5-d): a followed link's or Back's place, the
 * reveal of a page the scroll filter hides, Locate file… on the desktop and the places shown in
 * this tab or a new one. Called where the root declared `pendingLinkPlace`; its effects keep their
 * order and arrays (effects review §1 (b): the 120-frame retry and its cancel stay as they are).
 *
 * `revealHidden`, `showPlace` and `showActivePlace` are bound on the command port here: the
 * navigation, the stitch and the root's earlier code call them through it (`latestShowActivePlace`
 * before). `links` is declared later in the root (`usePdfAppLinks`): it is read when the effect
 * runs, through the input's getter.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { TileWindow } from '../../../../../app-windows/tile-window-context'
import { PDF_LINKS } from '../../../../../config/pdf-policy'
import { isSheetFileDocumentId } from '../../../../../persistence/sheet-file-ref'
import type { DocumentFileHost, FileHost } from '../../../../../platform/platform'
import { openProjectSheets, projectOfSheetsTab } from '../../../../../shell/project-sheets-route'
import { toast } from '../../../../../ui/components/sonner'
import { linkLocatedName, linkTargetPage } from '../../../../links/targets'
import type { PdfLinkFilesHost, PdfLinkPlace, usePdfLinks } from '../../../../links/use-pdf-links'
import type { PdfDocument } from '../../../../model/document'
import { findPdfPage } from '../../../../model/page-versions'
import type { PdfSheetFileSource } from '../../../../project/sheet-file-source'
import { projectRegister } from '../../../../store/project-pages'
import type { SheetStore } from '../../../../store/types'
import type { PdfPageHighlight, PdfPageViewController } from '../../../../view/page-view'
import type { PdfPresentation } from '../../../../workspace/contracts'
import type { PdfWorkspaceOperations } from '../../../../workspace/use-pdf-workspace'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import { sheetFilePlaceTarget, storePlace } from '../../../project-places'
import type { SheetStores } from '../../../use-sheet-stores'
import type { PdfAppRuntime } from '../../core'

/** Locate file…'s picker: the documents a link can name. */
export const LINK_LOCATE_ACCEPT = '.pdf,.auxx,application/pdf'

export interface LinkPlacesInput {
  activeDocument: PdfDocument | null
  sheetStores: SheetStores
  activeId: string | null
  tileWindow: TileWindow
  activeController: () => PdfPageViewController | undefined
  activePresentationId: string | null
  operations: PdfWorkspaceOperations
  flashLinkRegion: (highlight: PdfPageHighlight) => void
  activePresentation: PdfPresentation | null
  startHostedTool: (tool: { id: string }, run?: Omit<PdfOneOffRun, 'tool'>) => unknown
  /** Declared later in the root (a getter): read when the pending place's effect runs. */
  readonly links: ReturnType<typeof usePdfLinks>
  documentFiles: DocumentFileHost | undefined
  files: FileHost
  activeStore: SheetStore | null
  sheetFiles: PdfSheetFileSource
}

export function usePdfLinkPlaces(runtime: PdfAppRuntime, input: LinkPlacesInput) {
  const {
    activeDocument,
    sheetStores,
    activeId,
    tileWindow,
    activeController,
    activePresentationId,
    operations,
    flashLinkRegion,
    activePresentation,
    startHostedTool,
    documentFiles,
    files,
    activeStore,
    sheetFiles,
  } = input
  // ── Links (P5-d): following, the Back stack, the Link tool and its dialog ─────────────
  /** A place a followed link or Back shows once its document's tab is open and laid out. */
  const pendingLinkPlace = useRef<
    | (PdfLinkPlace & {
        tries: number
        /** Draw region on another document (LK9): the Link tool starts once the place shows. */
        regionTool?: boolean
      })
    | null
  >(null)
  const [linkPlaceTick, setLinkPlaceTick] = useState(0)
  /**
   * A page of the active tab its scroll filter hides (a project tab's Markups List row, search hit,
   * finding or link to a sheet outside the filter): the store widens the view, and `then` runs once
   * the view holds the page and the pane laid it out. False when the page is shown (or unknown).
   */
  const revealWait = useRef<{
    pageId: string
    then: () => void
    tries: number
  } | null>(null)
  const [revealTick, setRevealTick] = useState(0)
  const revealHidden = (pageId: string, then: () => void): boolean => {
    if (!activeDocument || findPdfPage(activeDocument, pageId)) return false
    if (!sheetStores.revealPages(activeId, [pageId])) return false
    revealWait.current = { pageId, then, tries: 0 }
    setRevealTick((n) => n + 1)
    return true
  }
  useEffect(() => {
    const wait = revealWait.current
    if (!wait) return
    if (!activeDocument || !findPdfPage(activeDocument, wait.pageId)) {
      if (wait.tries++ > 120) revealWait.current = null
      else {
        const frame = tileWindow.window.requestAnimationFrame(() => setRevealTick((n) => n + 1))
        return () => tileWindow.window.cancelAnimationFrame(frame)
      }
      return
    }
    revealWait.current = null
    const frame = tileWindow.window.requestAnimationFrame(() => wait.then())
    return () => tileWindow.window.cancelAnimationFrame(frame)
  }, [activeDocument, revealTick, tileWindow])
  const showLinkPlace = (place: PdfLinkPlace, document: PdfDocument) => {
    if (place.pageId && revealHidden(place.pageId, () => runtime.commands.showActivePlace(place)))
      return
    const pageId = place.pageId ?? linkTargetPage(document.pages, place)
    if (!pageId) {
      toast.warning('The linked page was not found in this PDF.')
      return
    }
    const controller = activeController()
    if (!controller) {
      if (activePresentationId) operations.updatePresentation(activePresentationId, { pageId })
      return
    }
    if (place.region) {
      // A region link (LK6) fits its box to the pane and flashes it on arrival (LK9; Q3).
      controller.fitBox(pageId, place.region)
      flashLinkRegion({ pageId, box: place.region, flash: true })
    } else if (place.view) {
      controller.zoomTo(place.view.zoom)
      controller.goToPage(pageId, place.view.centerMm, 'centre')
    } else controller.goToPage(pageId)
  }
  useEffect(() => {
    const pending = pendingLinkPlace.current
    if (!pending || pending.documentId !== activeId || !activeDocument) return
    // A new tab first fits its first page: the place is shown after that, once its view is up.
    if ((!activeController() || !activePresentation?.pageId) && pending.tries < 120) {
      const frame = tileWindow.window.requestAnimationFrame(() => {
        pending.tries++
        setLinkPlaceTick((n) => n + 1)
      })
      return () => tileWindow.window.cancelAnimationFrame(frame)
    }
    pendingLinkPlace.current = null
    showLinkPlace(pending, activeDocument)
    // Started on the tab the region is drawn on: a tool started before the switch ends with it.
    if (pending.regionTool) startHostedTool(input.links.tool)
  }, [activeId, activeDocument, activePresentation?.pageId, linkPlaceTick])
  // Desktop (coordination row "File resolution"): link targets by relative path, Locate file… with
  // the system's picker. A file opened for Locate file… is the document that becomes active next.
  const locateWait = useRef<{
    before: string | null
    name: string
    resolve: (entry: { id: string; name: string } | null) => void
  } | null>(null)
  useEffect(() => {
    const wait = locateWait.current
    if (!wait || !activeId || activeId === wait.before) return
    locateWait.current = null
    wait.resolve({ id: activeId, name: wait.name })
  }, [activeId])
  const linkFiles = useMemo<PdfLinkFilesHost | null>(
    () =>
      documentFiles
        ? {
            filePath: (documentId) => documentFiles.status(documentId).file?.path ?? null,
            openPath: (path, place) => {
              if (place) {
                pendingLinkPlace.current = { ...place, tries: 0 }
                setLinkPlaceTick((n) => n + 1)
              }
              void documentFiles.openPaths([path])
            },
            locate: async () => {
              const [file] = await files.pickFiles(LINK_LOCATE_ACCEPT)
              if (!file) return null
              locateWait.current?.resolve(null)
              const opened = new Promise<{ id: string; name: string } | null>((resolve) => {
                locateWait.current = {
                  before: activeId,
                  name: linkLocatedName(file.name),
                  resolve,
                }
                window.setTimeout(() => {
                  if (locateWait.current?.resolve !== resolve) return
                  locateWait.current = null
                  resolve(null)
                }, PDF_LINKS.locateWaitMs)
              })
              if (!(await documentFiles.openDropped([file]))) {
                locateWait.current = null
                return null
              }
              return opened
            },
          }
        : null,
    [documentFiles, files, activeId],
  )
  /** `showLinkPlace` on the active tab's view now (after a reveal widened it). */
  const showActivePlace = (place: PdfLinkPlace) => {
    if (activeDocument) showLinkPlace(place, activeDocument)
  }
  /** Shows a place: the page of the active tab, or another document's tab opened or switched to. */
  const showPlace = (place: PdfLinkPlace) => {
    // A sheet file (links, Compare: `sf-<sha256>`) shows in its project's sheets tab, framed as
    // asked (SG6: a level jump, `goto_view`, a match line): on the active tab when its store holds
    // the sheet, else through the request.
    if (isSheetFileDocumentId(place.documentId)) {
      const here = storePlace(activeStore, activeId, place)
      if (here && activeDocument) {
        showLinkPlace(here, activeDocument)
        return
      }
      void sheetFilePlaceTarget(
        { ...place, pageId: place.pageId ?? null },
        sheetFiles.registerOfDocument,
      ).then((target) => {
        if (!target || !openProjectSheets(target))
          toast.error('This sheet can only be shown in its project’s sheets.')
      })
      return
    }
    // A tab whose view is not up yet (a new Sheets tab) fits its first page when it is: the place
    // waits for that, as for a tab opened here.
    if (place.documentId === activeId && activeDocument && activeController()) {
      showLinkPlace(place, activeDocument)
      return
    }
    pendingLinkPlace.current = { ...place, tries: 0 }
    operations.openDocument(place.documentId)
    setLinkPlaceTick((n) => n + 1)
  }
  /**
   * A followed link's place in a new Sheets tab (⌘/Ctrl-click, a middle-click): a sheet file's or a
   * Sheets tab's page, as its register sheet framed as the link asks; false for any other place
   * (followed as a plain click's).
   */
  const showPlaceInNewTab = (place: PdfLinkPlace): boolean => {
    if (isSheetFileDocumentId(place.documentId)) {
      void sheetFilePlaceTarget(
        { ...place, pageId: place.pageId ?? null },
        sheetFiles.registerOfDocument,
      ).then((target) => {
        if (!target || !openProjectSheets({ ...target, newTab: 'tab' }))
          toast.error('This sheet can only be shown in its project’s sheets.')
      })
      return true
    }
    const tab = projectOfSheetsTab(place.documentId)
      ? sheetStores.projectTab(place.documentId)
      : null
    const project = tab?.project()
    const sheetId =
      project && place.pageId ? projectRegister(project).page(place.pageId)?.sheet.id : undefined
    if (!tab || !sheetId) return false
    return openProjectSheets({
      projectId: tab.projectId,
      sheetId,
      revisionPageId: place.pageId,
      frame: { view: place.view, ...(place.region ? { region: place.region } : {}) },
      newTab: 'tab',
    })
  }
  runtime.commands.bind({ revealHidden, showActivePlace, showPlace })
  return { pendingLinkPlace, revealHidden, linkFiles, showPlace, showPlaceInNewTab }
}
