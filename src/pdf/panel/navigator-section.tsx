/**
 * The PDF Navigator in the sidebar (PDF Navigator plan): the last section, closed by default,
 * showing the current page of the active pages tab (the tab markup editing works in, as the Markups
 * List follows it) with the part its page view shows as a rectangle. The picture fits the section's
 * width and the section's height follows the page's shape. It navigates as the overlay does (N8),
 * through the same camera path as the tab's pane.
 *
 * It always shows (no Hide when the page fits); on a phone (`PHONE_MAX_WIDTH_PX`) the section is
 * not there at all (N13). It leaves out what the tab's Hide/Isolate hides and fades the page with
 * its Fade drawing (N15). The page view's size comes from `pdfPaneSizes`, written by the tab's
 * pane, so a resize renders this section only, never the app.
 */
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { DropdownMenuCheckboxItem } from '../../ui/components/dropdown-menu'
import { SectionRow } from './section-row'
import { SIDEBAR_SECTION_ROW_PX } from '../../ui/components/split-sections-model'
import type { PageContentOf } from '../store/types'
import { updatePdfNavigator, usePdfNavigator } from '../app/navigator-preference'
import { measurementDrawer } from '../markups/render/measurements'
import type { PdfDocument } from '../model/document'
import type { HideIsolateView } from '../view/hide-isolate'
import { navigatorPictureSizeForWidth, navigatorSlot } from '../view/navigator'
import { useNavigatorMarkups } from '../view/navigator-markups'
import { useNavigatorWideWindow } from '../view/navigator-overlay'
import { NavigatorPicture } from '../view/navigator-picture'
import { type PageFoldPlace, stackPages } from '../view/page-layout'
import type { PdfPageFade } from '../view/page-view'
import { useHeaderFooterMarkups } from '../view/use-header-footers'
import { usePdfPaneSize } from '../workspace/pane-sizes'
import type { PdfCamera, PdfPresentation } from '../workspace/contracts'
import { usePageFormDraws, usePageMarkups } from './page-thumbnail'
import { usePdfSidebarSectionOpen } from './sidebar-sections'

export interface PdfNavigatorSectionProps {
  /** The active pages tab and its document; null without one (the empty state). */
  presentation: PdfPresentation | null
  document: PdfDocument | null
  /** What each page of `document` is drawn from (`PdfPageViewProps.contentOf`). */
  contentOf: PageContentOf
  /** The tab's hidden set resolved and Fade drawing, as its pane receives them (N15). */
  hideIsolate?: HideIsolateView | null
  fadeDrawing?: PdfPageFade | null
  /** The tab's View › Show headers and footers, and the author they name. */
  showHeaderFooters?: boolean
  author?: string
  /** A camera for the tab: its pane's page view change `{ camera, pageId }`. */
  onCamera(presentationId: string, camera: PdfCamera, pageId: string): void
  /** The folds of hidden sheets among `document.pages`, as its page view gets them. */
  folds?: readonly PageFoldPlace[]
}

/** Space under the picture inside the section, CSS px. */
const PICTURE_GAP_PX = 8

export function PdfNavigatorSection(props: PdfNavigatorSectionProps) {
  const wide = useNavigatorWideWindow()
  const [open, setOpen] = usePdfSidebarSectionOpen('navigator')
  const preferences = usePdfNavigator()
  const [widthPx, setWidthPx] = useState(0)
  const observer = useRef<ResizeObserver | null>(null)
  // The picture fits the width of the section's body, measured on its own wrapper.
  const measureRef = useCallback((element: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = () => setWidthPx(Math.floor(element.clientWidth))
    const observing = new (ownerWindow(element).ResizeObserver)(measure)
    observer.current = observing
    observing.observe(element)
    measure()
  }, [])

  const { presentation, document, folds } = props
  const slotPage = useMemo(() => {
    if (!presentation || !document) return null
    const layout = stackPages(
      document.pages,
      presentation.rotation,
      { mode: presentation.pageMode, coverPage: presentation.coverPage },
      undefined,
      folds,
    )
    const slot = navigatorSlot(layout, presentation.pageId)
    const page = slot ? document.pages.find((p) => p.id === slot.pageId) : undefined
    return slot && page ? { layout, slot, page } : null
  }, [presentation, document, folds])
  const size = slotPage
    ? navigatorPictureSizeForWidth(slotPage.slot, widthPx)
    : { width: widthPx, height: 0 }

  // N13: nothing on a phone.
  if (!wide) return null
  return (
    <SectionRow
      sectionId="navigator"
      label="Navigator"
      icon={<SidebarIcon id="navigator-page" />}
      open={open}
      onToggle={() => setOpen(!open)}
      description="The current page of the active tab; drag the rectangle to pan."
      // Tall enough for the whole picture until the user sizes the section.
      defaultRows={Math.max(2, Math.ceil((size.height + PICTURE_GAP_PX) / SIDEBAR_SECTION_ROW_PX))}
      menu={
        <>
          <DropdownMenuCheckboxItem
            checked={preferences.markups}
            onCheckedChange={(checked) => updatePdfNavigator({ markups: checked === true })}
          >
            Show markups
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={preferences.overlay}
            onCheckedChange={(checked) => updatePdfNavigator({ overlay: checked === true })}
          >
            Show on page
          </DropdownMenuCheckboxItem>
        </>
      }
    >
      <div ref={measureRef} data-pdf-navigator-section="" className="w-full pb-2">
        {presentation && document && slotPage ? (
          widthPx > 0 && (
            <NavigatorSectionPicture
              {...props}
              presentation={presentation}
              document={document}
              showMarkups={preferences.markups}
              size={size}
              {...slotPage}
            />
          )
        ) : (
          <p className="panel-empty">No PDF open</p>
        )}
      </div>
    </SectionRow>
  )
}

function NavigatorSectionPicture(
  props: PdfNavigatorSectionProps & {
    presentation: PdfPresentation
    document: PdfDocument
    showMarkups: boolean
    size: { width: number; height: number }
    layout: ReturnType<typeof stackPages>
    slot: NonNullable<ReturnType<typeof navigatorSlot>>
    page: PdfDocument['pages'][number]
  },
) {
  const { presentation, document, page } = props
  const viewport = usePdfPaneSize(presentation.id)
  const drawMarkup = useMemo(() => measurementDrawer(document), [document])
  const pageMarkups = usePageMarkups(document).get(page.id)
  const formDraws = usePageFormDraws(document).get(page.id)
  const headerFooters = useHeaderFooterMarkups(document, {
    shown: props.showHeaderFooters !== false,
    ...(props.author ? { author: props.author } : {}),
  }).get(page.id)
  const { markups, fade } = useNavigatorMarkups(page.id, pageMarkups, {
    hideIsolate: props.hideIsolate ?? null,
    fadeDrawing: props.fadeDrawing ?? null,
    showMarkups: props.showMarkups,
  })
  const latestOnCamera = useRef(props.onCamera)
  latestOnCamera.current = props.onCamera
  const presentationId = presentation.id
  const onCamera = useCallback(
    (camera: PdfCamera, pageId: string) => latestOnCamera.current(presentationId, camera, pageId),
    [presentationId],
  )
  return (
    <NavigatorPicture
      content={props.contentOf(page.id)}
      page={page}
      layout={props.layout}
      slot={props.slot}
      presentationId={presentationId}
      camera={presentation.camera}
      viewport={viewport}
      markups={markups}
      fade={fade}
      layerVisibility={presentation.layerVisibility}
      drawMarkup={drawMarkup}
      {...(headerFooters ? { headerFooters } : {})}
      {...(formDraws ? { formDraws } : {})}
      size={props.size}
      onCamera={onCamera}
      className="rounded-sm ring-1 ring-border"
    />
  )
}
