/**
 * The board canvas's painter: one frame of the board on its 2D canvas, board mm Y up at the camera.
 *
 * Bottom to top: perimeter strips (DB16); clips, each its paper and page from the shared page tiles
 * (`ClipTileLayer`) clipped to its region's loops (even-odd, holes open: DB22), its masks paper
 * white with their outlines (DB23), the callouts the Connector tool anchors to, its outline,
 * name and why it is not drawn; connectors (DB9) and the selected one's handles; the armed tool's
 * `connectors` layer; markups (DB13, BA1) with their highlight boxes and a selected one's grips; a
 * selected clip's grips; the armed tool's `top` layer. The chain of the hovered (else the selected)
 * item dims the rest (DB10).
 */
import { ownerWindow } from '../../../app-windows/owner'
import {
  type BoardCalloutSpot,
  calloutSpotCorners,
  chainHasConnector,
  connectorChain,
  legMiddles,
} from '../../../board/connectors'
import { clipOutlines, pageToBoard, regionBounds } from '../../../board/geometry'
import { regionLoops } from '../../../board/loops'
import { type Affine2, applyAffine, invertAffine, multiplyAffine } from '../../../geometry/affine2'
import { boundsOf } from '../../../geometry/vec2'
import type { BoardClip, BoardStrip } from '../../../board/model'
import type { PdfCamera } from '../../workspace/contracts'
import { findPdfPage } from '../../model/page-versions'
import { cssPxPerMm } from '../../view/page-layout'
import { markupItemBounds, paintBoardMarkups } from '../markups'
import { type BoardViewport, visibleBoardBox } from '../board-camera'
import type { ClipSourceResolver } from '../clip-sources'
import type { ClipTileLayer } from '../clip-tiles'
import {
  BOARD_DASHES,
  CONNECTOR_LOOK,
  dashes,
  paintConnector,
  paintConnectorHandles,
} from '../connector-drawing'
import { paintStrip } from '../strip-drawing'
import { BOARD_LOOK, boardColors } from './board-look'
import { annotationGrips, clipGrips } from './grips'
import { paintClipMasks, traceLoops } from './clip-path'
import type { BoardScene } from './scene'
import type { BoardPaint, BoardPaintLayer } from './tools/tool'

export interface BoardFrameInput {
  canvas: HTMLCanvasElement
  viewport: BoardViewport
  camera: PdfCamera
  scene: BoardScene
  selection: readonly string[]
  hover: string | null
  dark: boolean
  readOnly: boolean
  tiles: ClipTileLayer
  sources: ClipSourceResolver
  /** The callouts to outline on each clip (the Connector tool armed), else null. */
  calloutSpots: ((clip: BoardClip) => readonly BoardCalloutSpot[]) | null
  stripLabels?(strip: BoardStrip): { labels: readonly string[]; total: string | null }
  /**
   * Edit sketch on a clip: the whole source page of clip `clipId` drawn at `alpha` around it, at
   * the clip's placement, under every clip.
   */
  fadedPage?: { clipId: string; alpha: number } | null
  /** The armed tool's overlay on a layer. */
  overlay?(paint: BoardPaint, layer: BoardPaintLayer): void
}

/** Paints one frame; writes the frame's telemetry on the canvas (`data-tiles`, `data-draw-ms`). */
export function paintBoardFrame(input: BoardFrameInput): void {
  const { canvas: element, viewport, camera, scene, hover, tiles, sources } = input
  if (!viewport.width || !viewport.height) return
  const board = scene.board
  const started = performance.now()
  const look = boardColors(input.dark)
  const dpr = ownerWindow(element).devicePixelRatio || 1
  const width = Math.round(viewport.width * dpr)
  const height = Math.round(viewport.height * dpr)
  if (element.width !== width || element.height !== height) {
    element.width = width
    element.height = height
  }
  const ctx = element.getContext('2d')
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = look.background
  ctx.fillRect(0, 0, width, height)
  const s = cssPxPerMm(camera.zoom)
  // Board mm → device px.
  const screen: Affine2 = [
    s * dpr,
    0,
    0,
    -s * dpr,
    (viewport.width / 2 - camera.pan.x * s) * dpr,
    (viewport.height / 2 + camera.pan.y * s) * dpr,
  ]
  const paint: BoardPaint = { ctx, screen, dpr, pxPerMm: s, colors: look, scene }
  const toScreen = (p: { x: number; y: number }) => {
    const q = applyAffine(screen, p)
    return { x: q.x / dpr, y: q.y / dpr }
  }
  const visible = visibleBoardBox(camera, viewport)
  const selected = new Set(input.selection)
  // The chain of the hovered item, else of the selection (DB10): the rest is dimmed.
  const chain = connectorChain(board.items, hover ? [hover] : input.selection)
  const dimming = chainHasConnector(board, chain)
  const dimmed = (id: string) => dimming && !chain.has(id)

  // Perimeter strips under the clips placed on them (DB16).
  for (const strip of scene.strips) {
    ctx.globalAlpha = dimmed(strip.id) ? CONNECTOR_LOOK.dimmedAlpha + 0.15 : 1
    const labels = input.stripLabels?.(strip) ?? { labels: [], total: null }
    paintStrip(ctx, strip, {
      toDevice: screen,
      pxPerMm: s * dpr,
      dpr,
      labels: labels.labels,
      total: labels.total,
      selected: selected.has(strip.id),
      hovered: hover === strip.id,
      selectionColor: look.selection,
      hoverColor: look.hover,
      strip: scene.stripNow(strip),
    })
  }
  ctx.globalAlpha = 1

  // Clips.
  tiles.beginFrame()
  const faded = input.fadedPage && scene.clips.find((clip) => clip.id === input.fadedPage?.clipId)
  if (faded && input.fadedPage) {
    const document = sources.document(faded.source.documentId)
    const page = document ? findPdfPage(document, faded.source.pageId) : undefined
    if (page) {
      const toBoard = pageToBoard(
        faded.source.region,
        scene.placementOf(faded),
        scene.pageRotation(faded),
      )
      const toDevice = multiplyAffine(screen, toBoard)
      const bounds = { x: 0, y: 0, width: page.widthMm, height: page.heightMm }
      const toPage = invertAffine(toBoard)
      const corners = [
        { x: visible.x, y: visible.y },
        { x: visible.x + visible.width, y: visible.y },
        { x: visible.x + visible.width, y: visible.y + visible.height },
        { x: visible.x, y: visible.y + visible.height },
      ].map((p) => applyAffine(toPage, p))
      ctx.save()
      ctx.globalAlpha = input.fadedPage.alpha
      ctx.setTransform(...toDevice)
      ctx.beginPath()
      ctx.rect(0, 0, page.widthMm, page.heightMm)
      ctx.fillStyle = look.paper
      ctx.fill()
      ctx.clip()
      tiles.drawClip(ctx, {
        clipId: `${faded.id}:page`,
        documentId: faded.source.documentId,
        pageId: faded.source.pageId,
        bounds,
        visible: boundsOf(corners),
        toDevice,
        devicePxPerMm: s * scene.placementOf(faded).zoom * dpr,
        markups: faded.showMarkups,
      })
      ctx.restore()
    }
  }
  for (const clip of scene.clips) {
    ctx.globalAlpha = dimmed(clip.id) ? CONNECTOR_LOOK.dimmedAlpha + 0.15 : 1
    const placement = scene.placementOf(clip)
    const rotation = scene.pageRotation(clip)
    const outlines = clipOutlines(clip.source.region, placement, rotation)
    const box = boundsOf(outlines.flat())
    if (
      box.x > visible.x + visible.width ||
      box.y > visible.y + visible.height ||
      box.x + box.width < visible.x ||
      box.y + box.height < visible.y
    )
      continue
    const toBoard = pageToBoard(clip.source.region, placement, rotation)
    const toDevice = multiplyAffine(screen, toBoard)
    // The paper under the page, clipped to the region's loops (even-odd: holes stay open, DB22).
    ctx.save()
    ctx.setTransform(...toDevice)
    ctx.beginPath()
    traceLoops(ctx, regionLoops(clip.source.region))
    ctx.fillStyle = look.paper
    ctx.fill('evenodd')
    ctx.clip('evenodd')
    const toPage = invertAffine(toBoard)
    const visiblePage = boundsOf(
      [
        { x: visible.x, y: visible.y },
        { x: visible.x + visible.width, y: visible.y },
        { x: visible.x + visible.width, y: visible.y + visible.height },
        { x: visible.x, y: visible.y + visible.height },
      ].map((p) => applyAffine(toPage, p)),
    )
    const { drawn, error } = tiles.drawClip(ctx, {
      clipId: clip.id,
      documentId: clip.source.documentId,
      pageId: clip.source.pageId,
      bounds: regionBounds(clip.source.region),
      visible: visiblePage,
      toDevice,
      devicePxPerMm: s * placement.zoom * dpr,
      markups: clip.showMarkups,
    })
    // Masks over the page and its markups (DB23).
    paintClipMasks(ctx, clip.masks, toDevice, {
      paper: look.paper,
      devicePxPerBoardMm: s * dpr,
    })
    ctx.restore()
    // The Connector tool outlines the callouts it anchors to.
    if (input.calloutSpots) {
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.strokeStyle = look.selection
      ctx.fillStyle = look.selection
      ctx.lineWidth = 1.5 * dpr
      for (const spot of input.calloutSpots(clip)) {
        const corners = calloutSpotCorners(spot).map((p) => applyAffine(toDevice, p))
        ctx.beginPath()
        corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
        ctx.closePath()
        ctx.globalAlpha = 0.15
        ctx.fill()
        ctx.globalAlpha = 1
        ctx.stroke()
      }
      ctx.restore()
    }
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    // Every loop of the outline (DB22), for the selection and hover too.
    const rings = outlines.map((ring) => ring.map((p) => applyAffine(screen, p)))
    const points = rings.flat()
    ctx.beginPath()
    for (const ring of rings) {
      ring.forEach((p, index) => (index ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.closePath()
    }
    const isSelected = selected.has(clip.id)
    ctx.lineWidth = (isSelected ? 2 : hover === clip.id ? 2 : 1) * dpr
    ctx.strokeStyle = isSelected ? look.selection : hover === clip.id ? look.hover : look.outline
    ctx.stroke()
    // Its name, and why it is not drawn.
    const message =
      error ?? (sources.get(clip.source.documentId) === null && !drawn ? 'Loading…' : null)
    const caption = clip.name ?? clip.source.viewRef?.title ?? null
    const top = boundsOf(points)
    ctx.font = `${BOARD_LOOK.captionPx * dpr}px system-ui, sans-serif`
    ctx.textBaseline = 'bottom'
    if (caption && top.width > 60 * dpr) {
      ctx.fillStyle = look.caption
      ctx.fillText(caption, top.x, top.y - 3 * dpr, top.width)
    }
    if (message) {
      ctx.fillStyle = error ? look.error : look.caption
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'center'
      ctx.fillText(message, top.x + top.width / 2, top.y + top.height / 2, top.width)
      ctx.textAlign = 'left'
    }
    ctx.restore()
  }
  ctx.globalAlpha = 1
  tiles.endFrame()
  // Telemetry for the benchmark and the browser spec: the clips' images and this draw's time.
  const stats = tiles.frameStats()
  element.dataset.tiles = String(stats.wanted)
  element.dataset.tilesDone = stats.ready === stats.wanted ? '1' : '0'
  element.dataset.drawMs = (performance.now() - started).toFixed(2)

  // Connectors over the clips (DB9), in the board's style unless they have their own.
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  const connectorById = new Map(scene.connectors.map((item) => [item.id, item]))
  for (const route of scene.resolvedConnectors()) {
    const connector = connectorById.get(route.id)
    if (!connector) continue
    paintConnector(ctx, route, {
      toDevice: screen,
      pxPerMm: s * dpr,
      dpr,
      style: connector.style ?? board.settings.connectorStyle,
      selected: selected.has(route.id),
      hovered: hover === route.id,
      haloColor: look.selection,
      dimmed: dimmed(route.id),
    })
  }
  // The handles of a single selected connector.
  const selectedRoute = scene.selectedConnectorRoute(input.selection)
  if (selectedRoute && !input.readOnly) {
    const { connector, route } = selectedRoute
    const bends = scene.bendsOf(connector)
    paintConnectorHandles(
      ctx,
      bends,
      legMiddles(route.start, bends, route.end).map((leg) => leg.point),
      screen,
      dpr,
      { fill: look.paper, stroke: look.selection },
    )
  }
  input.overlay?.(paint, 'connectors')

  // Markups (DB13, BA1) over the clips, on the board's page.
  const annotations = scene.annotationsNow()
  paintBoardMarkups(ctx, annotations, screen)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  for (const annotation of annotations) {
    const isSelected = selected.has(annotation.id)
    if (!isSelected && hover !== annotation.id) continue
    const box = markupItemBounds(annotation)
    const a = applyAffine(screen, { x: box.x, y: box.y + box.height })
    const b = applyAffine(screen, { x: box.x + box.width, y: box.y })
    ctx.strokeStyle = isSelected ? look.selection : look.hover
    ctx.lineWidth = dpr
    ctx.setLineDash(dashes(BOARD_DASHES.halo, dpr))
    ctx.strokeRect(a.x - 2 * dpr, a.y - 2 * dpr, b.x - a.x + 4 * dpr, b.y - a.y + 4 * dpr)
    ctx.setLineDash([])
  }
  const half = (BOARD_LOOK.gripPx / 2) * dpr
  const singleAnnotation = scene.selectedAnnotation(input.selection)
  // A locked item (DB20): a padlock at its top right instead of grips.
  const lockedAnnotation =
    input.selection.length === 1
      ? scene.annotations.find((item) => item.id === input.selection[0] && item.markup.locked)
      : undefined
  if (lockedAnnotation && !input.readOnly) {
    const box = markupItemBounds(lockedAnnotation)
    const corner = applyAffine(screen, { x: box.x + box.width, y: box.y + box.height })
    paintPadlock(ctx, corner, dpr, look)
  } else if (singleAnnotation && !input.readOnly) {
    ctx.fillStyle = look.paper
    ctx.strokeStyle = look.selection
    ctx.lineWidth = 1.5 * dpr
    for (const grip of annotationGrips(singleAnnotation, 1 / s)) {
      const at = applyAffine(screen, grip.point)
      ctx.beginPath()
      if (grip.shape === 'round') ctx.arc(at.x, at.y, half, 0, Math.PI * 2)
      else ctx.rect(at.x - half, at.y - half, 2 * half, 2 * half)
      ctx.fill()
      ctx.stroke()
    }
  }

  // Grips of a single selected clip.
  const single = scene.selectedClip(input.selection)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  const lockedClip =
    input.selection.length === 1
      ? scene.clips.find((clip) => clip.id === input.selection[0] && clip.locked)
      : undefined
  if (lockedClip && !input.readOnly) {
    // The corner drawn top right on screen, whatever the clip's turn.
    const corners = clipGrips(scene, lockedClip, toScreen).corners
    const corner = corners.reduce((best, p) => (p.x - p.y > best.x - best.y ? p : best))
    paintPadlock(ctx, { x: corner.x * dpr, y: corner.y * dpr }, dpr, look)
  } else if (single && !input.readOnly) {
    const grips = clipGrips(scene, single, toScreen)
    ctx.fillStyle = look.paper
    ctx.strokeStyle = look.selection
    ctx.lineWidth = 1.5 * dpr
    for (const corner of grips.corners) {
      ctx.fillRect(corner.x * dpr - half, corner.y * dpr - half, 2 * half, 2 * half)
      ctx.strokeRect(corner.x * dpr - half, corner.y * dpr - half, 2 * half, 2 * half)
    }
    ctx.beginPath()
    ctx.moveTo(grips.topMid.x * dpr, grips.topMid.y * dpr)
    ctx.lineTo(grips.turn.x * dpr, grips.turn.y * dpr)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(grips.turn.x * dpr, grips.turn.y * dpr, half, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  input.overlay?.(paint, 'top')
}

/**
 * The padlock of a locked selected item: a small closed lock in a paper disc beside the item's
 * top-right corner (`at`, device px), drawn in the selection colour.
 */
export function paintPadlock(
  ctx: CanvasRenderingContext2D,
  at: { x: number; y: number },
  dpr: number,
  look: { paper: string; selection: string },
): void {
  const r = (BOARD_LOOK.gripPx / 2 + 4) * dpr
  const x = at.x + r
  const y = at.y - r
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = look.paper
  ctx.strokeStyle = look.selection
  ctx.lineWidth = 1.5 * dpr
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  const w = r * 0.9
  const h = r * 0.7
  ctx.fillStyle = look.selection
  ctx.fillRect(x - w / 2, y - h / 4, w, h)
  ctx.beginPath()
  ctx.arc(x, y - h / 4, w / 3, Math.PI, 0)
  ctx.stroke()
  ctx.restore()
}
