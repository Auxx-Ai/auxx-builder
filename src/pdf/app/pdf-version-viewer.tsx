/**
 * An earlier version of a sheet, read-only: a sheet's Versions (Pages context menu, Inspector) open
 * the version here, in a page view of its own with its markups and a banner "Earlier version of
 * A-101 (superseded)", and Back closes it. The view pans and zooms only: nothing is picked or
 * edited, so the version cannot change (the command layer refuses it anyway,
 * `refuseSupersededEdits`).
 *
 * On a project tab the document is the sheet's revision stack (`revision-stack.ts`): any earlier
 * revision, drawn from its own sheet file (opened through `openContent`), with its snapshot
 * markups, under the banner "A-201 Rev 2 (superseded by Bulletin 3)". The clouds of the issue that
 * brought the revision are drawn on it when the Changes tile's dropdown chooses that issue (on the
 * revision itself, never mapped), and a change picked in the tile is framed (`frameBox`). Its
 * footer holds Rev ▾ and the Overlay menu with Revision ▸ (`toolbar`), and the revision chosen
 * there is drawn on this revision as on the tab (`liveOverlay`, `LiveSheetOverlay`), in Two colors
 * with the revision shown tinted (`pageTint`).
 */
import { useTileWindow } from '../../app-windows/tile-window-context'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { PdfBox } from '../../integrations/pdf'
import { ProjectCompareLayer } from '../compare/project-compare-layer'
import type { CompareLayerRegions } from '../compare/project-compare'
import type { PageContentOf } from '../store/types'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent, DialogFooter } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import { measurementDrawer } from '../markups/render/measurements'
import type { PdfPageAppearances } from '../appearance/page-appearance-context'
import { usePdfEffectiveAppearance } from '../appearance/use-pdf-appearance'
import { LiveSheetOverlay, type LiveSheetOverlayProps } from '../overlay/live-overlay-layer'
import { liveOverlayStore } from '../overlay/live-overlay-store'
import { OverlayLegend, paneOverlayLegend } from '../overlay/overlay-legend'
import type { RevisionOverlayModel } from '../overlay/revision-overlay'
import { overlayPageTint } from '../overlay/overlay-blend'
import type { PdfDocument } from '../model/document'
import { findPdfPage, versionBanner } from '../model/page-versions'
import { PdfPageView, type PdfPageViewController, type PdfPageViewState } from '../view'
import { defaultPdfCamera } from '../workspace/state'

export interface PdfVersionViewerProps {
  document: PdfDocument
  /**
   * What each page is drawn from, earlier versions included (`filePageContentOf`: the document's
   * source holds every version's page).
   */
  contentOf: PageContentOf
  /**
   * Opens the version's file when it is not open yet (a project's sheet file); `contentOf` answers
   * once it is (the view draws again when a returned promise settles). Absent: every page's file
   * is open (a PDF's source).
   */
  openContent?: (pageId: string) => unknown
  /** The earlier version shown. */
  pageId: string
  /** The banner and the dialog's crumb; absent: `versionBanner`. */
  banner?: string
  /** The dialog's title (default "Earlier version"). */
  title?: string
  dark: boolean
  onClose: () => void
  /** Compare's clouds by page id (`projectCompareLayer`); this page's are drawn. */
  compareLayer?: CompareLayerRegions | null
  /** Framed once the view has a size instead of the whole page. */
  frameBox?: PdfBox
  /** Rev ▾ and the Overlay menu, before Back; absent: Back only. */
  toolbar?: ReactNode
  /** A revision overlaid on this one (`useRevisionOverlay`'s pane, OV8), or null. */
  liveOverlay?: LiveSheetOverlayProps | null
  /** The revision overlay's model, for its legend. */
  revisionModel?: RevisionOverlayModel | null
}

export function PdfVersionViewer({
  document,
  contentOf,
  openContent,
  pageId,
  banner: bannerText,
  title = 'Earlier version',
  dark,
  onClose,
  compareLayer,
  frameBox,
  toolbar,
  liveOverlay,
  revisionModel = null,
}: PdfVersionViewerProps) {
  const tileWindow = useTileWindow()
  const page = findPdfPage(document, pageId)
  const pages = useMemo(() => (page ? [page] : []), [page])
  const markups = useMemo(
    () => document.records.markups.filter((markup) => markup.pageId === pageId),
    [document.records.markups, pageId],
  )
  const [view, setView] = useState<PdfPageViewState>(() => ({
    camera: defaultPdfCamera(),
    pageId,
    rotation: 0,
    pageMode: 'single',
    coverPage: false,
    layerVisibility: {},
  }))
  const controller = useRef<PdfPageViewController | null>(null)
  // Once per version shown (the app passes a new function each render).
  const open = useRef(openContent)
  open.current = openContent
  const opening = !contentOf(pageId)
  const [, setOpened] = useState(0)
  useEffect(() => {
    if (!opening) return
    let live = true
    void Promise.resolve(open.current?.(pageId))
      .catch(() => null)
      .then(() => live && setOpened((count) => count + 1))
    return () => {
      live = false
    }
  }, [opening, pageId])
  const framed = useRef(frameBox)
  framed.current = frameBox
  useEffect(() => {
    const frame = tileWindow.window.requestAnimationFrame(() =>
      framed.current
        ? controller.current?.fitBox(pageId, framed.current)
        : controller.current?.fitPage(),
    )
    return () => tileWindow.window.cancelAnimationFrame(frame)
  }, [pageId, tileWindow])
  const clouds = compareLayer?.get(pageId)?.length ? compareLayer : null
  const overlaid = liveOverlay?.views.get(pageId)?.length ? liveOverlay : null
  // The revision shown, tinted while a Two colors overlay is on.
  const pageTint = overlayPageTint(overlaid)
  // A comparison follows the appearance here too.
  const appearance = usePdfEffectiveAppearance(false)
  const pageAppearances = useMemo<PdfPageAppearances>(
    () => ({ pane: appearance, ofPage: () => appearance }),
    [appearance],
  )
  const banner = bannerText ?? versionBanner(document, pageId)
  const legend = overlaid
    ? paneOverlayLegend({
        pane: overlaid,
        pageId,
        live: liveOverlayStore().get(),
        revision: revisionModel,
      })
    : null
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent position="tc" innerClassName="p-0" size="xl">
        <DialogNav title={title} description={banner} crumbs={[{ label: banner }]} />
        <p role="status" className="border-b px-4 py-2 text-sm" data-testid="pdf-version-banner">
          {banner}
        </p>
        <div
          className="relative h-[min(60dvh,640px)] w-full"
          data-testid="pdf-version-view"
          data-overlay-blend={
            overlaid ? (overlaid.colors.multiply ? 'multiply' : 'alpha') : undefined
          }
        >
          {page && (
            <PdfPageView
              contentOf={contentOf}
              pages={pages}
              view={view}
              onChange={(change) => setView((current) => ({ ...current, ...change }))}
              panMode
              interactive={false}
              dark={dark}
              controllerRef={controller}
              label={banner}
              pageTint={pageTint}
              pageAppearanceOf={pageAppearances.ofPage}
              pageAppearances={pageAppearances}
              markups={markups}
              drawMarkup={measurementDrawer(document)}
              hiddenMarkupLayerIds={
                new Set(document.layers.filter((layer) => !layer.visible).map((l) => l.id))
              }
              {...((clouds || overlaid) && {
                overlays: {
                  tool: (
                    <>
                      {overlaid && <LiveSheetOverlay {...overlaid} interactive={false} />}
                      {clouds && (
                        <ProjectCompareLayer regions={clouds} testId="pdf-version-compare-clouds" />
                      )}
                    </>
                  ),
                },
              })}
            />
          )}
          <OverlayLegend legend={legend} appearance={appearance} />
        </div>
        <DialogFooter className="shrink-0 border-t px-4 py-1">
          {toolbar && (
            <div className="mr-auto flex items-center gap-1" data-testid="pdf-version-toolbar">
              {toolbar}
            </div>
          )}
          <Button variant="outline" onClick={onClose}>
            Back
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
