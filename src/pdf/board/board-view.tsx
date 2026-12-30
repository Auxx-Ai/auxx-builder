/**
 * The board's canvas: unbounded paper mm at 1:1, Y up, drawn on one 2D canvas. This component owns
 * the canvas, its size, the camera, the frame schedule and the keys every tool shares; the rest is
 * in `canvas/`:
 *
 * - `canvas/painter.ts` paints a frame: strips, clips from the PDF tabs' shared page tiles
 *   (`ClipTileLayer`: drawn in workers, only the visible part, at the level their size needs),
 *   connectors, annotations, the chain highlight and the selection's grips.
 * - `canvas/scene.ts` is the board as shown now (the armed tool's preview) and its hits.
 * - `canvas/tools/` are the tools the pointer goes to: Select (picks, marquee, moves, grips), the
 *   Connector tool, the Perimeter strip tool, Edit sketch on a clip and the PDF markup tools hosted
 *   on the board (`pdf-tool.ts`) (`BoardCanvasTool`).
 * - `canvas/use-board-camera.ts` pans and zooms as the PDF page view: the wheel pans,
 *   Ctrl/⌘-wheel (and a trackpad pinch) zooms at the pointer, eased; middle or Space drag pans; a
 *   two-finger touch pinches. Fit shows everything (`fit`).
 *
 * Keys: Delete removes the selection; Escape drops what the tool has pending, then ends the tool,
 * then clears the selection; ⌘/Ctrl A selects every item; the arrows nudge the selection (one undo
 * step per run of presses; Shift a larger step). A right-click selects what is under it and opens
 * the pane's menu (`onContext`). The selection is the tab's (`PdfSelectionStore`, with the hovered
 * item); each release that edits is one undo step through the pane.
 */
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react'
import { isElement } from '../../app-windows/dom-guards'
import { ownerWindow } from '../../app-windows/owner'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { boardItemFrame } from '../../board/connectors'
import type { BoardDocument } from '../../board/document'
import { clipOutline } from '../../board/geometry'
import { boundsOf } from '../../geometry/vec2'
import { type BoardClip, boardItemLocked, type BoardMarkupItem } from '../../board/model'
import { loadFontMetricsFor, TEXT_FAMILIES } from '../../geometry/text-fonts'
import { type PdfSelectionStore, usePdfSelection } from '../interaction/selection'
import { findPdfPage } from '../model/page-versions'
import { cssPxPerMm } from '../view/page-layout'
import type { PdfCamera } from '../workspace/contracts'
import { arrowDirection } from '../../shell/tools/selection-nudge'
import { markupItemBounds } from './markups'
import { boardToScreen, type BoardViewport, fitBox, screenToBoard, zoomAt } from './board-camera'
import { boardItemCounts } from './board-status'
import { paintBoardFrame } from './canvas/painter'
import { BoardScene } from './canvas/scene'
import { createClipSketchTool } from './canvas/tools/clip-sketch-tool'
import { CLIP_SKETCH_LOOK } from './clip-sketch/clip-sketch-session'
import { createConnectorTool } from './canvas/tools/connector-tool'
import { createPdfToolBridgeTool } from './canvas/tools/pdf-tool'
import { createSelectTool } from './canvas/tools/select-tool'
import { createStripTool } from './canvas/tools/strip-tool'
import type {
  BoardCanvasEvents,
  BoardCanvasTool,
  BoardPointer,
  BoardToolHost,
} from './canvas/tools/tool'
import { useBoardCamera } from './canvas/use-board-camera'
import type { BoardKeyCommand } from './board-controllers'
import { captionTextWidth, ClipGoToButton, clipGoToSpot, CLIP_GO_TO } from './clip-go-to-button'
import type { ClipSourceResolver } from './clip-sources'
import type { ClipTileLayer } from './clip-tiles'

/** The ids Select all takes: every clip, connector, markup and strip. */
export const selectableIds = (board: BoardDocument): string[] =>
  board.items
    .filter(
      (item) =>
        item.kind === 'clip' ||
        item.kind === 'connector' ||
        item.kind === 'markup' ||
        item.kind === 'strip',
    )
    .map((item) => item.id)

export { BOARD_LOOK } from './canvas/board-look'

/** What the canvas offers its pane and the app (the toolbar, the View menu, the status bar). */
export interface BoardViewController {
  fit(): void
  zoomBy(factor: number): void
  /** Sets the zoom (1: printed size), keeping the view's centre. */
  zoomTo(zoom: number): void
  /**
   * Runs a command of the app's keys on this board: false when it does not apply now (the pane
   * registers it; the canvas alone has none).
   */
  command?(id: BoardKeyCommand): boolean
}

/** The board's tools: Select (the default), Connector (DB9) and Perimeter strip (DB16). */
export type BoardTool = 'select' | 'connector' | 'strip'

export interface BoardViewProps extends BoardCanvasEvents {
  board: BoardDocument
  camera: PdfCamera
  onCamera(camera: PdfCamera): void
  /** The tab's selection (ids and the hovered item). */
  selection: PdfSelectionStore
  sources: ClipSourceResolver
  /** The clips' page images and markups (`clip-tiles.ts`); it asks the canvas to draw again. */
  tiles: ClipTileLayer
  /** Changes when a source arrived (draw again). */
  drawVersion: number
  dark: boolean
  /** The running tool; absent: Select. A running PDF tool (`pdfTool`) takes Select's place. */
  tool?: BoardTool
  /**
   * A text box or callout as its text is being typed in place: drawn instead of the saved one, so
   * the box grows with the text.
   */
  editedMarkup?: BoardMarkupItem | null
  /** The canvas element, for drops (`registerBoardDropTarget`). */
  canvasRef?: Ref<HTMLDivElement>
  controllerRef?: Ref<BoardViewController>
}

type ToolKey = 'select' | 'connector' | 'pdf-tool' | 'strip' | 'clip-sketch'

export function BoardView(props: BoardViewProps) {
  const host = useRef<HTMLDivElement | null>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const [canvasElement, setCanvasElement] = useState<HTMLCanvasElement | null>(null)
  const canvasRefCallback = useCallback((element: HTMLCanvasElement | null) => {
    canvas.current = element
    setCanvasElement(element)
  }, [])
  const [viewport, setViewport] = useState<BoardViewport>({ width: 0, height: 0 })
  const viewportNow = useRef(viewport)
  viewportNow.current = viewport
  const latest = useRef(props)
  latest.current = props
  const selected = usePdfSelection(props.selection)
  // A press runs on the canvas (the Go to source button hides).
  const [pressing, setPressing] = useState(false)
  const goToRect = useRef<{ left: number; top: number; clipId: string } | null>(null)
  const measureCaption = useMemo(() => captionTextWidth(), [])

  // One instance of each tool for the canvas's life; the armed one takes the pointer.
  const tools = useMemo<Record<ToolKey, BoardCanvasTool>>(
    () => ({
      select: createSelectTool(),
      connector: createConnectorTool(),
      'pdf-tool': createPdfToolBridgeTool(),
      strip: createStripTool(),
      'clip-sketch': createClipSketchTool(),
    }),
    [],
  )
  const toolKey: ToolKey = props.clipSketch
    ? 'clip-sketch'
    : props.pdfTool && !props.readOnly
      ? 'pdf-tool'
      : props.tool === 'strip'
        ? 'strip'
        : props.tool === 'connector'
          ? 'connector'
          : 'select'
  const active = tools[toolKey]
  const activeNow = useRef(active)
  activeNow.current = active
  // A tool put down drops what it had pending (a connector's source, a strip's chain).
  useEffect(() => {
    for (const [key, tool] of Object.entries(tools)) if (key !== toolKey) tool.reset()
  }, [tools, toolKey])

  useImperativeHandle(props.canvasRef, () => host.current as HTMLDivElement, [])

  // The canvas follows its pane's size.
  useEffect(() => {
    const element = host.current
    if (!element) return
    const observer = new (ownerWindow(element).ResizeObserver)(() => {
      const box = element.getBoundingClientRect()
      setViewport({ width: Math.round(box.width), height: Math.round(box.height) })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const pageRotation = useCallback((clip: BoardClip): number => {
    const document = latest.current.sources.document(clip.source.documentId)
    return document ? (findPdfPage(document, clip.source.pageId)?.rotation ?? 0) : 0
  }, [])

  // The frame schedule: every change asks for one frame; the tiles ask when an image arrives.
  const tile = useTileWindow()
  const frame = useRef(0)
  const drawRef = useRef<() => void>(() => {})
  const schedule = useCallback(() => {
    if (frame.current) return
    frame.current = tile.window.requestAnimationFrame(() => {
      frame.current = 0
      drawRef.current()
    })
  }, [tile])
  // Cleared on cancel too: StrictMode (dev) runs this cleanup on a kept instance, and a stale id
  // would make `schedule` skip every later frame (a blank board).
  useEffect(
    () => () => {
      tile.window.cancelAnimationFrame(frame.current)
      frame.current = 0
    },
    [tile],
  )

  /** What the tools read and call. */
  const toolHost = useMemo<BoardToolHost>(
    () => ({
      get events() {
        return latest.current
      },
      get board() {
        return latest.current.board
      },
      get selection() {
        return latest.current.selection
      },
      get readOnly() {
        return !!latest.current.readOnly
      },
      scene: () => {
        const edited = latest.current.editedMarkup
        return new BoardScene(
          latest.current.board,
          activeNow.current.preview?.() ?? (edited ? { annotation: edited } : null),
          pageRotation,
        )
      },
      toScreen: (p) => boardToScreen(latest.current.camera, viewportNow.current, p),
      mmPerPixel: () => 1 / cssPxPerMm(latest.current.camera.zoom),
      schedule,
    }),
    [pageRotation, schedule],
  )

  drawRef.current = () => {
    const element = canvas.current
    if (!element) return
    const { camera, selection, sources, tiles, dark, readOnly } = latest.current
    const state = selection.get()
    const tool = activeNow.current
    paintBoardFrame({
      canvas: element,
      viewport: viewportNow.current,
      camera,
      scene: toolHost.scene(),
      selection: state.ids,
      hover: state.hoveredId,
      dark,
      readOnly: !!readOnly,
      tiles,
      sources,
      calloutSpots:
        tool === tools.connector && !readOnly
          ? (clip) => latest.current.calloutSpots?.(clip) ?? []
          : null,
      stripLabels: latest.current.stripLabels,
      fadedPage: latest.current.clipSketch
        ? { clipId: latest.current.clipSketch.clipId, alpha: CLIP_SKETCH_LOOK.pageAlpha }
        : null,
      overlay: tool.paint ? (paint, layer) => tool.paint?.(paint, layer, toolHost) : undefined,
    })
  }

  // The camera: the page view's pan and zoom on this canvas.
  const camera = useBoardCamera({
    canvas: canvasElement,
    camera: props.camera,
    viewport,
    onCamera: (next) => latest.current.onCamera(next),
  })

  const fit = useCallback(() => {
    const scene = new BoardScene(latest.current.board, null, pageRotation)
    const points = scene.clips.flatMap((clip) =>
      clipOutline(clip.source.region, clip.placement, pageRotation(clip)),
    )
    for (const annotation of scene.annotations) {
      const box = markupItemBounds(annotation)
      points.push({ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height })
    }
    for (const strip of scene.strips) points.push(...(boardItemFrame(strip)?.outline ?? []))
    const next = fitBox(points.length ? boundsOf(points) : null, viewportNow.current)
    if (next) camera.emit(next)
  }, [pageRotation, camera])

  useImperativeHandle(props.controllerRef, () => {
    const zoomBy = (factor: number) => {
      const { width, height } = viewportNow.current
      camera.emit(
        zoomAt(camera.live(), viewportNow.current, { x: width / 2, y: height / 2 }, factor),
      )
    }
    return {
      fit,
      zoomBy,
      zoomTo: (zoom) => zoomBy(zoom / camera.live().zoom),
    }
  }, [fit, camera])

  // A new board shows its clips: fit once when the camera was never set (zoom 1 at the origin).
  const fitted = useRef(false)
  useEffect(() => {
    if (fitted.current || !viewport.width) return
    fitted.current = true
    const { camera: shown } = latest.current
    if (shown.zoom === 1 && shown.pan.x === 0 && shown.pan.y === 0) fit()
  }, [viewport, fit])

  // A clip image arrived or a level settled: draw again (no React render).
  useEffect(() => props.tiles.subscribe(schedule), [props.tiles, schedule])
  // Text of annotations lays out with the font metrics: draw again once they are read.
  const [fontsRead, setFontsRead] = useState(false)
  useEffect(() => {
    let live = true
    void loadFontMetricsFor(TEXT_FAMILIES)
      .catch(() => [])
      .then(() => {
        if (live) setFontsRead(true)
      })
    return () => {
      live = false
    }
  }, [])
  useEffect(schedule, [
    schedule,
    viewport,
    props.board,
    props.camera,
    selected,
    props.drawVersion,
    props.dark,
    props.tool,
    props.pdfTool,
    props.editedMarkup,
    props.clipSketch,
    fontsRead,
  ])

  // Pointer --------------------------------------------------------------------------------------
  const pointerOf = (event: {
    clientX: number
    clientY: number
    shiftKey: boolean
    altKey: boolean
    metaKey: boolean
    ctrlKey: boolean
  }): BoardPointer => {
    const box = host.current!.getBoundingClientRect()
    const at = { x: event.clientX - box.left, y: event.clientY - box.top }
    return {
      at,
      board: screenToBoard(latest.current.camera, viewportNow.current, at),
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
    }
  }
  /** A pan of the shared pan and zoom runs (middle or Space drag, a pinch). */
  const panning = (element: HTMLCanvasElement) =>
    element.dataset.scenePan === 'true' || element.dataset.spacePan === 'true'

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    host.current?.focus({ preventScroll: true })
    if (event.button !== 0 || panning(event.currentTarget)) return
    if (active.down(pointerOf(event), toolHost)) {
      event.currentTarget.setPointerCapture(event.pointerId)
      setPressing(true)
    }
  }

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (panning(event.currentTarget)) return
    const pointer = pointerOf(event)
    if (!active.busy()) {
      let over =
        latest.current.pdfTool || !active.hovers
          ? null
          : toolHost.scene().hitIdAt(pointer.board, toolHost.mmPerPixel())
      // On the way to the Go to source button (outside the clip) the clip stays hovered.
      const button = goToRect.current
      const pad = CLIP_GO_TO.gapPx
      if (
        !over &&
        button &&
        pointer.at.x >= button.left - pad &&
        pointer.at.x <= button.left + CLIP_GO_TO.sizePx + pad &&
        pointer.at.y >= button.top - pad &&
        pointer.at.y <= button.top + CLIP_GO_TO.sizePx + pad
      )
        over = button.clipId
      if (over !== props.selection.get().hoveredId) props.selection.setHovered(over)
    }
    active.move(pointer, toolHost)
  }

  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
    setPressing(false)
    if (!active.busy()) return
    active.up(pointerOf(event), toolHost)
    schedule()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const { selection, readOnly } = latest.current
    const ids = selection.get().ids
    // A PDF tool's own keys first: Backspace takes its last point back before deleting anything.
    if (toolKey === 'pdf-tool' && active.keyDown?.(event, toolHost)) return
    if (
      (event.key === 'Delete' || event.key === 'Backspace') &&
      ids.length &&
      toolKey !== 'clip-sketch'
    ) {
      event.preventDefault()
      event.stopPropagation()
      if (!readOnly) latest.current.onDelete(ids)
      return
    }
    if (active.keyDown?.(event, toolHost)) return
    // The arrows nudge the selection with Select at rest (PCL-4's rule; Shift: a larger step).
    const direction = arrowDirection(event.key)
    if (
      direction &&
      toolKey === 'select' &&
      !active.busy() &&
      !event.altKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      ids.length &&
      !readOnly
    ) {
      if (latest.current.onNudge?.(direction, event.shiftKey, toolHost.mmPerPixel())) {
        event.preventDefault()
        event.stopPropagation()
      }
      return
    }
    if (event.key === 'Escape' && active.cancel(toolHost)) {
      event.stopPropagation()
      schedule()
      return
    }
    if (event.key === 'Escape' && toolKey !== 'select') {
      event.stopPropagation()
      latest.current.onToolDone?.()
      return
    }
    if (event.key === 'Escape' && ids.length) {
      event.stopPropagation()
      selection.clear()
      schedule()
      return
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      event.stopPropagation()
      selection.select(selectableIds(latest.current.board))
    }
  }

  // A right-click selects the item under it (unless it is selected) or clears the selection on
  // empty board; the pane's menu opens with what is selected then (DB20).
  const onContextMenu = (event: MouseEvent<HTMLCanvasElement>) => {
    if (active.busy()) return
    const { selection } = latest.current
    const hit = toolHost.scene().hitIdAt(pointerOf(event).board, toolHost.mmPerPixel())
    if (hit) {
      if (!selection.get().ids.includes(hit)) selection.select([hit])
    } else if (selection.get().ids.length) selection.clear()
    latest.current.onContext?.(hit)
    schedule()
  }

  const hover = selected.hoveredId
  // Go to source: over the hovered clip, else the one selected clip; hidden while a press runs (a
  // drag, a grip), with another tool armed and in Edit sketch.
  const goTo = (() => {
    if (toolKey !== 'select' || pressing || !viewport.width) return null
    const clipById = (id: string | null) =>
      props.board.items.find((item): item is BoardClip => item.kind === 'clip' && item.id === id)
    const clip =
      clipById(hover) ?? (selected.ids.length === 1 ? clipById(selected.ids[0]) : undefined)
    if (!clip) return null
    const spot = clipGoToSpot({
      clip,
      placement: clip.placement,
      pageRotationCw: pageRotation(clip),
      toScreen: (p) => boardToScreen(props.camera, viewport, p),
      textWidth: measureCaption,
    })
    return { clip, spot }
  })()
  goToRect.current = goTo ? { ...goTo.spot, clipId: goTo.clip.id } : null
  // Test hooks: the selection's bounds (board mm, rounded), how many items are locked and the
  // camera (`data-board-camera`: pan x, pan y, CSS px per mm).
  const selectedBounds = useMemo(() => {
    if (!selected.ids.length) return ''
    const scene = new BoardScene(props.board, null, pageRotation)
    const chosen = new Set(selected.ids)
    const points = scene.clips
      .filter((clip) => chosen.has(clip.id))
      .flatMap((clip) => clipOutline(clip.source.region, clip.placement, pageRotation(clip)))
    for (const annotation of scene.annotations.filter((item) => chosen.has(item.id))) {
      const box = markupItemBounds(annotation)
      points.push({ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height })
    }
    if (!points.length) return ''
    const box = boundsOf(points)
    return [box.x, box.y, box.width, box.height].map((value) => Math.round(value)).join(' ')
  }, [props.board, selected.ids, pageRotation])
  const counts = useMemo(
    () => ({
      ...boardItemCounts(props.board.items),
      locked: props.board.items.filter(boardItemLocked).length,
    }),
    [props.board],
  )
  const cursor =
    active.cursor ??
    (hover && props.board.items.some((item) => item.id === hover && item.kind === 'connector')
      ? 'pointer'
      : hover
        ? 'move'
        : 'default')

  return (
    <div
      ref={host}
      className="relative h-full w-full overflow-hidden outline-none"
      tabIndex={0}
      data-board-canvas=""
      data-clip-count={counts.clip}
      data-connector-count={counts.connector}
      data-tool={props.tool ?? 'select'}
      data-annotation-count={counts.markup}
      data-strip-count={counts.strip}
      data-locked-count={counts.locked}
      data-selected-bounds={selectedBounds}
      data-board-camera={`${props.camera.pan.x} ${props.camera.pan.y} ${cssPxPerMm(props.camera.zoom)}`}
      data-clip-sketch={props.clipSketch?.clipId ?? ''}
      data-board-tool={props.pdfTool?.toolId ?? ''}
      data-selected-count={selected.ids.length}
      // The canvas inherits this cursor; the shared pan sets its own while it pans.
      style={{ cursor }}
      onKeyDown={onKeyDown}
    >
      <canvas
        ref={canvasRefCallback}
        className="absolute inset-0 h-full w-full touch-none"
        aria-label={`Board ${props.board.name}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={(event) => {
          // Onto the Go to source button: its clip stays hovered.
          const to = event.relatedTarget
          if (!(isElement(to) && to.closest('[data-clip-go-to]'))) props.selection.setHovered(null)
          active.leave?.(toolHost)
        }}
        onDoubleClick={(event) => active.doubleClick?.(pointerOf(event), toolHost)}
        onContextMenu={onContextMenu}
      />
      {goTo && (
        <ClipGoToButton
          clip={goTo.clip}
          spot={goTo.spot}
          onOpen={(clip) => latest.current.onOpenSource(clip)}
        />
      )}
    </div>
  )
}
