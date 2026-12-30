/**
 * The board Navigator in the sidebar: on a board tab the last section, in place of the PDF
 * Navigator (N12), closed by default and not there on a phone (N13). It shows the whole board in
 * miniature (its content bounds plus a margin, `navigator.ts`) with the part the canvas shows as a
 * rectangle, and navigates as the PDF's does (N8): a click centres the view there and goes on as a
 * drag, a drag of the rectangle pans, the wheel zooms about the pointer, a double-click fits the
 * board. Each camera goes to `onCamera` (`operations.updateCamera`), the path the canvas's own pan
 * and wheel steps take.
 *
 * **The picture** is the board painter (`paintBoardFrame`) run on the section's own canvas at the
 * miniature's scale: clips from their PDFs' low-resolution page images (at that scale no finer
 * tile level is asked, `clipTileLevel`), through a tile layer of the section's own so its holds
 * never let go of the canvas's tiles; connectors, strips and markups as the canvas draws them. It
 * paints again when the board changes (its store's document), a source arrives or an image is
 * ready, never on a camera change: the rectangle follows the live camera (`pdfLiveCameras`) by its
 * element's style, with no render (the `PRP-1` rule). The canvas's size comes from `pdfPaneSizes`,
 * written by the board's pane.
 */
import { SidebarIcon } from '../../../ui/icons/sidebar-icon'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { ownerWindow } from '../../../app-windows/owner'
import { useTileWindow } from '../../../app-windows/tile-window-context'
import type { BoardDocument } from '../../../board/document'
import type { BoardBox, BoardClip } from '../../../board/model'
import { SectionRow } from '../../panel/section-row'
import { SIDEBAR_SECTION_ROW_PX } from '../../../ui/components/split-sections-model'
import { findPdfPage } from '../../model/page-versions'
import { usePdfSidebarSectionOpen } from '../../panel/sidebar-sections'
import { useNavigatorWideWindow } from '../../view/navigator-overlay'
import { placeNavigatorRect, useNavigatorPointer } from '../../view/navigator-pointer'
import { pdfLiveCameras } from '../../workspace/camera-store'
import type { PdfCamera } from '../../workspace/contracts'
import { usePdfPaneSize } from '../../workspace/pane-sizes'
import { fitBox } from '../board-camera'
import { boardPageContentBounds } from '../board-page-document'
import { paintBoardFrame } from '../canvas/painter'
import { BoardScene } from '../canvas/scene'
import { ClipTileLayer } from '../clip-tiles'
import {
  boardNavigatorCenterCamera,
  boardNavigatorDragCamera,
  boardNavigatorFrame,
  boardNavigatorPaintCamera,
  boardNavigatorRect,
  type BoardNavigatorSize,
  boardNavigatorSize,
  boardNavigatorWheelCamera,
} from './navigator'
import { type BoardNavigatorSource, useBoardNavigatorSource } from './navigator-sources'

export interface BoardNavigatorSectionProps {
  /** The board tab (its presentation), or null while none is active. */
  presentationId: string | null
  /** The tab's saved camera (`PdfPresentation.camera`), shown while it has no live one. */
  camera: PdfCamera
  dark: boolean
  /** A camera for the tab (`operations.updateCamera`). */
  onCamera(presentationId: string, camera: PdfCamera): void
}

/** Space under the picture inside the section, CSS px. */
const PICTURE_GAP_PX = 8

export function BoardNavigatorSection(props: BoardNavigatorSectionProps) {
  const wide = useNavigatorWideWindow()
  const [open, setOpen] = usePdfSidebarSectionOpen('boardNavigator')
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
  const source = useBoardNavigatorSource(props.presentationId)
  const board = useBoardDocument(source)
  const frame = useMemo(
    () => (board ? boardNavigatorFrame(boardPageContentBounds(board.items)) : null),
    [board],
  )
  const size = frame ? boardNavigatorSize(frame, widthPx) : { width: widthPx, height: 0 }

  // N13: nothing on a phone.
  if (!wide) return null
  return (
    <SectionRow
      sectionId="boardNavigator"
      label="Navigator"
      icon={<SidebarIcon id="navigator-page" />}
      open={open}
      onToggle={() => setOpen(!open)}
      description="The whole board; click to go there, drag the rectangle to pan."
      // Tall enough for the whole picture until the user sizes the section.
      defaultRows={Math.max(2, Math.ceil((size.height + PICTURE_GAP_PX) / SIDEBAR_SECTION_ROW_PX))}
    >
      <div ref={measureRef} data-board-navigator-section="" className="w-full pb-2">
        {source && board && frame && props.presentationId ? (
          size.width > 0 && (
            <BoardNavigatorPicture
              {...props}
              presentationId={props.presentationId}
              source={source}
              board={board}
              frame={frame}
              size={size}
            />
          )
        ) : source && board ? (
          <p className="panel-empty">Empty board</p>
        ) : null}
      </div>
    </SectionRow>
  )
}

const NO_SUBSCRIPTION = () => () => {}

/** The board as its store holds it now, rendered when it changes (an edit, Undo, a save). */
function useBoardDocument(source: BoardNavigatorSource | null): BoardDocument | null {
  const store = source?.store ?? null
  return useSyncExternalStore(store ? store.subscribe : NO_SUBSCRIPTION, () =>
    store ? store.document : null,
  )
}

function BoardNavigatorPicture(
  props: BoardNavigatorSectionProps & {
    presentationId: string
    source: BoardNavigatorSource
    board: BoardDocument
    frame: BoardBox
    size: BoardNavigatorSize
  },
) {
  const { presentationId, source, board, frame, size, camera, dark } = props
  const viewport = usePdfPaneSize(presentationId)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rectRef = useRef<HTMLDivElement>(null)
  const latest = useRef({ ...props, viewport })
  latest.current = { ...props, viewport }

  // The section's own tile layer over the tab's reads (made in an effect: StrictMode safe).
  const { sources, readerOf } = source
  const [tiles, setTiles] = useState<ClipTileLayer | null>(null)
  const tilesNow = useRef<ClipTileLayer | null>(null)
  tilesNow.current = tiles
  useEffect(() => {
    const layer = new ClipTileLayer({ source: (id) => sources.get(id), readerOf })
    setTiles(layer)
    return () => layer.dispose()
  }, [sources, readerOf])

  // The picture: painted in the next frame after a change, never per camera step.
  const tile = useTileWindow()
  const frameRequest = useRef(0)
  const paints = useRef(0)
  const schedule = useCallback(() => {
    if (frameRequest.current) return
    frameRequest.current = tile.window.requestAnimationFrame(() => {
      frameRequest.current = 0
      const element = canvasRef.current
      const tiles = tilesNow.current
      const { board: shown, frame: framed, size: sized, dark: darkNow } = latest.current
      const { sources } = latest.current.source
      if (!element || !tiles) return
      const pageRotation = (clip: BoardClip): number => {
        const document = sources.document(clip.source.documentId)
        return document ? (findPdfPage(document, clip.source.pageId)?.rotation ?? 0) : 0
      }
      paintBoardFrame({
        canvas: element,
        viewport: sized,
        camera: boardNavigatorPaintCamera(framed, sized),
        scene: new BoardScene(shown, null, pageRotation),
        selection: [],
        hover: null,
        dark: darkNow,
        readOnly: true,
        tiles,
        sources,
        calloutSpots: null,
      })
      paints.current += 1
      element.dataset.boardNavigatorPaints = String(paints.current)
    })
  }, [tile])
  useEffect(
    () => () => {
      tile.window.cancelAnimationFrame(frameRequest.current)
      frameRequest.current = 0
    },
    [tile],
  )
  useEffect(() => tiles?.subscribe(schedule), [tiles, schedule])
  useEffect(schedule, [
    schedule,
    tiles,
    board,
    frame,
    size.width,
    size.height,
    dark,
    source.version,
  ])

  // The rectangle follows the live camera without rendering.
  useLayoutEffect(() => {
    const place = () => {
      const element = rectRef.current
      if (element)
        placeNavigatorRect(
          element,
          boardNavigatorRect(frame, pdfLiveCameras.get(presentationId) ?? camera, viewport),
        )
    }
    place()
    return pdfLiveCameras.subscribe(presentationId, place)
  }, [presentationId, frame, camera, viewport.width, viewport.height])

  const { pictureRef, handlers } = useNavigatorPointer({
    cameraNow: () => pdfLiveCameras.get(latest.current.presentationId) ?? latest.current.camera,
    rectOf: (at) => boardNavigatorRect(latest.current.frame, at, latest.current.viewport),
    center: (at, point) => boardNavigatorCenterCamera(latest.current.frame, at, point),
    drag: (start, delta) => boardNavigatorDragCamera(latest.current.frame, start, delta),
    zoom: (at, point, deltaY) => boardNavigatorWheelCamera(latest.current.frame, at, point, deltaY),
    // Fit board: the content bounds with the canvas's fit margin.
    fit: () => {
      const bounds = boardPageContentBounds(latest.current.board.items)
      return bounds
        ? fitBox(
            {
              x: bounds.minX,
              y: bounds.minY,
              width: bounds.maxX - bounds.minX,
              height: bounds.maxY - bounds.minY,
            },
            latest.current.viewport,
          )
        : null
    },
    viewportHeight: () => latest.current.viewport.height,
    emit: (next) => latest.current.onCamera(latest.current.presentationId, next),
  })

  return (
    <div
      ref={pictureRef}
      data-board-navigator-picture=""
      // Test hook: the frame shown, board mm rounded (it grows as items are placed).
      data-board-navigator-frame={[frame.x, frame.y, frame.width, frame.height]
        .map((value) => Math.round(value))
        .join(' ')}
      className="relative cursor-crosshair overflow-hidden rounded-sm ring-1 ring-border"
      style={{ width: size.width, height: size.height, touchAction: 'none' }}
      {...handlers}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="block"
        style={{ width: size.width, height: size.height }}
      />
      {/* The visible part; its shadow dims the rest of the board. */}
      <div
        ref={rectRef}
        aria-hidden="true"
        data-board-navigator-rect=""
        className="absolute cursor-move border-2 border-info bg-info/10 shadow-[0_0_0_9999px_rgb(0_0_0/0.16)]"
        style={{ display: 'none' }}
      />
    </div>
  )
}
