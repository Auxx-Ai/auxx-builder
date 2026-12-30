/**
 * Edit sketch on a clip as a board tool. The running session is the pane's (`useClipSketch`),
 * reached through `BoardCanvasEvents.clipSketch`; this tool turns the canvas's presses, moves and
 * releases into the session's events (a press that travels is a drag, else a click; the second
 * press of a run is also a double-click, as the PDF tool host counts them) and paints the session's
 * preview over the board through the clip's page → board mapping. The faded rest of the source page
 * is the painter's (`fadedPage`).
 */
import {
  DRAG_START_PX,
  ROUND_MARK_STYLE,
  MODIFY_REFERENCE,
  PDF_SKETCH_LOOK,
  SKETCH_SESSION_STYLE,
} from '../../../../config/editor-policy'
import { type Affine2, applyAffine, multiplyAffine } from '../../../../geometry/affine2'
import type { CurveSegment } from '../../../../geometry/sketch/curves'
import type { Point2 } from '../../../../geometry/vec2'
import { beyondDragThreshold } from '../../../../scene/interaction/pointer-drag'
import { SCENE_FIXED_COLORS } from '../../../../scene/scene-theme'
import { sketchReferenceLook } from '../../../../scene/primitives/sketch-modify-marks'
import { displayCurvePoints } from '../../../../scene/sketch-style-core'
import { pageMarkPalette } from '../../../appearance/page-overlay-colors'
import { pageReferenceExtension } from '../../../edit/transform-marks'
import { marqueeLabel } from '../../../interaction/picking'
import { paintMarkups } from '../../../markups/render/canvas-markups'
import type { MarkupBatchDrawer } from '../../../markups/render/markup-batch-drawing'
import { PDF_MOVE_GRIP, PDF_MOVE_GRIP_ARROWS } from '../../../tools/move-grip-look'
import {
  PDF_KEY_FIELD,
  type PdfSketchModifyMarks,
  type PdfToolEvent,
  type PdfToolMarker,
  type PdfToolMarquee,
  type PdfToolMoveGrip,
  type PdfToolPointer,
  type PdfToolPreview,
  pdfToolMeasurementSegments,
  pdfToolMeasurementsAt,
} from '../../../tools/common'
import { clickEvents, type CountedPress, pressCount } from '../../../tools/host/use-pdf-tool-host'
import { MARQUEE_LOOK } from '../board-look'
import type { BoardCanvasTool, BoardPaint, BoardPointer } from './tool'

/** What the tool reads of the running session (made by `useClipSketch`). */
export interface ClipSketchBridge {
  clipId: string
  /** A board pointer as the session's pointer (page mm in the session's stack). */
  pointer(pointer: BoardPointer, boardMmPerPixel: number): PdfToolPointer | null
  send(event: PdfToolEvent): void
  preview(): PdfToolPreview | null
  /** Page mm → board mm of the clip now. */
  pageToBoard(): Affine2 | null
  /** How the preview's drafts draw (the source PDF's measurements), or null. */
  drawer(): MarkupBatchDrawer | null
  /** Space goes to the session now (Draw offset side, a quarter turn). */
  takesSpace(): boolean
  /** The plain keys the session takes now (X and Y while a clicked grip follows the pointer). */
  keys(): readonly string[]
  /** Escape: steps back in the session, else Cancel. */
  escape(): void
  /** ⌘/Ctrl Enter: Finish. */
  finish(): void
}

export function createClipSketchTool(): BoardCanvasTool {
  let press: { at: { x: number; y: number }; dragging: boolean; count: number } | null = null
  let last: CountedPress | null = null
  return {
    id: 'clip-sketch',
    cursor: 'crosshair',
    hovers: false,
    down(pointer, host) {
      const bridge = host.events.clipSketch
      if (!bridge) return false
      const time = performance.now()
      const count = pressCount(last, time, pointer.at)
      last = { time, screen: pointer.at, count }
      press = { at: pointer.at, dragging: false, count }
      return true
    },
    move(pointer, host) {
      const bridge = host.events.clipSketch
      if (!bridge) return
      const sample = bridge.pointer(pointer, host.mmPerPixel())
      if (!sample) return
      if (!press) return bridge.send({ type: 'move', pointer: sample })
      if (!press.dragging) {
        if (!beyondDragThreshold(press.at, pointer.at, { px: DRAG_START_PX.item, touch: true }))
          return bridge.send({ type: 'move', pointer: sample })
        press.dragging = true
        const start = bridge.pointer(
          { ...pointer, at: press.at, board: boardAt(host, press.at, pointer) },
          host.mmPerPixel(),
        )
        bridge.send({
          type: 'drag-start',
          ...(press.count > 1 ? { presses: press.count } : {}),
          pointer: start ?? sample,
        })
      }
      bridge.send({ type: 'drag', pointer: sample })
      host.schedule()
    },
    // Off the canvas with no press: the session's hover goes (what a press takes).
    leave(host) {
      const bridge = host.events.clipSketch
      if (!bridge || press) return
      bridge.send({
        type: 'move',
        pointer: { stack: { x: 0, y: 0 }, mmPerPixel: host.mmPerPixel(), left: true },
      })
      host.schedule()
    },
    up(pointer, host) {
      const bridge = host.events.clipSketch
      const was = press
      press = null
      if (!bridge || !was) return
      const sample = bridge.pointer(pointer, host.mmPerPixel())
      if (!sample) return
      if (was.dragging) bridge.send({ type: 'drag-end', pointer: sample })
      else for (const event of clickEvents(sample, 1, was.count)) bridge.send(event)
    },
    keyDown(event, host) {
      const bridge = host.events.clipSketch
      if (!bridge) return false
      const mod = event.metaKey || event.ctrlKey
      const take = () => {
        event.preventDefault()
        event.stopPropagation()
        host.schedule()
        return true
      }
      if (event.key === 'Escape') {
        bridge.escape()
        return take()
      }
      if (event.key === 'Enter') {
        if (mod) bridge.finish()
        else bridge.send({ type: 'enter' })
        return take()
      }
      if (mod && event.key.toLowerCase() === 'z') {
        bridge.send({
          type: 'typed',
          input: { field: 'sketch.command', value: event.shiftKey ? 'redo' : 'undo' },
        })
        return take()
      }
      if (!mod && (event.key === 'Delete' || event.key === 'Backspace')) {
        bridge.send({ type: 'typed', input: { field: 'sketch.command', value: 'delete' } })
        return take()
      }
      const key = event.key.toLowerCase()
      if (!mod && !event.altKey && !event.shiftKey && bridge.keys().includes(key)) {
        bridge.send({ type: 'typed', input: { field: PDF_KEY_FIELD, value: key } })
        return take()
      }
      if (event.key === ' ' && bridge.takesSpace()) {
        bridge.send({
          type: 'typed',
          input: { field: 'key.space', value: true },
          ...(event.shiftKey ? { shift: true } : {}),
        })
        return take()
      }
      return false
    },
    cancel(host) {
      host.events.clipSketch?.escape()
      return true
    },
    busy: () => press !== null,
    paint(paint, layer, host) {
      const bridge = host.events.clipSketch
      if (layer !== 'top' || !bridge) return
      const toBoard = bridge.pageToBoard()
      const preview = bridge.preview()
      if (!toBoard || !preview) return
      paintClipSketchPreview(paint, multiplyAffine(paint.screen, toBoard), preview, bridge.drawer())
    },
    reset() {
      press = null
    },
  }
}

/** A sketch session's node colour (on paper in both themes); null for other markers. */
function sketchMarkerColor(marker: PdfToolMarker): string | null {
  switch (marker.role) {
    case 'edit':
      return PDF_SKETCH_LOOK.line
    case 'selected':
      return PDF_SKETCH_LOOK.selection
    case 'hovered':
      return PDF_SKETCH_LOOK.hover
    case 'selected-hovered':
      return PDF_SKETCH_LOOK.selectionHover
    case 'loose':
      return PDF_SKETCH_LOOK.warning
    default:
      return null
  }
}

/** Board mm of a canvas point, from the pointer's own pair (the camera's scale is uniform). */
function boardAt(
  host: { mmPerPixel(): number },
  at: { x: number; y: number },
  pointer: BoardPointer,
): { x: number; y: number } {
  const mm = host.mmPerPixel()
  return {
    x: pointer.board.x + (at.x - pointer.at.x) * mm,
    y: pointer.board.y - (at.y - pointer.at.y) * mm,
  }
}

/**
 * A session's marquee on the board's canvas, in the look of the shared `.marquee-overlay` (no DOM
 * rectangle here: a clip turns freely and what gets selected is square to its page, so this can
 * stand at an angle). Drawn with the preview, so the camera and the session's end need nothing more.
 */
function paintMarquee(
  { ctx, dpr }: BoardPaint,
  toDevice: Affine2,
  { from, to, crossing }: PdfToolMarquee,
): void {
  const look = crossing ? MARQUEE_LOOK.crossing : MARQUEE_LOOK.window
  const corners = [from, { x: to.x, y: from.y }, to, { x: from.x, y: to.y }].map((point) =>
    applyAffine(toDevice, point),
  )
  ctx.beginPath()
  corners.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
  ctx.closePath()
  ctx.fillStyle = look.fill
  ctx.fill()
  ctx.strokeStyle = look.line
  ctx.lineWidth = dpr
  ctx.setLineDash(crossing ? MARQUEE_LOOK.dash.map((length) => length * dpr) : [])
  ctx.stroke()
  ctx.setLineDash([])
  const label = marqueeLabel(crossing)
  const left = Math.min(...corners.map((p) => p.x))
  const top = Math.min(...corners.map((p) => p.y)) - 23 * dpr
  ctx.font = `${10 * dpr}px system-ui, sans-serif`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = look.labelFill
  ctx.fillRect(left, top, ctx.measureText(label).width + 10 * dpr, 16 * dpr)
  ctx.fillStyle = look.label
  ctx.fillText(label, left + 5 * dpr, top + 8 * dpr)
}

/**
 * The palette of what is painted over a clip: the working chains are painted in their paper values
 * (`PDF_SKETCH_LOOK`) whatever the board's look, so these match them.
 */
const CLIP_MARKS = pageMarkPalette('original')

/** One stroke, in CSS px and a device transform; the dash in CSS px too. */
function strokePolyline(
  { ctx, dpr }: BoardPaint,
  toDevice: Affine2,
  points: readonly Point2[],
  look: { color: string; widthPx: number; dashPx?: readonly number[]; opacity?: number },
): void {
  if (points.length < 2) return
  ctx.globalAlpha = look.opacity ?? 1
  ctx.strokeStyle = look.color
  ctx.lineWidth = look.widthPx * dpr
  ctx.setLineDash((look.dashPx ?? []).map((length) => length * dpr))
  ctx.beginPath()
  points.forEach((point, i) => {
    const p = applyAffine(toDevice, point)
    if (i === 0) ctx.moveTo(p.x, p.y)
    else ctx.lineTo(p.x, p.y)
  })
  ctx.stroke()
  ctx.setLineDash([])
  ctx.globalAlpha = 1
}

const curvePoints = (segment: CurveSegment): Point2[] => [
  segment.start,
  ...displayCurvePoints(segment),
]

/**
 * A running modify tool's marks, as `SketchModifyMarks` draws them on a page: the same widths and
 * dashes in CSS px at any zoom, so `dpr` is all the scale they take and `toDevice` only places them.
 */
function paintModifyMarks(
  paint: BoardPaint,
  toDevice: Affine2,
  marks: PdfSketchModifyMarks,
  extendReference: boolean,
): void {
  const { ctx, dpr } = paint
  const stroke = (points: readonly Point2[], look: Parameters<typeof strokePolyline>[3]) =>
    strokePolyline(paint, toDevice, points, look)
  const blue = CLIP_MARKS.selection
  const dash = [MODIFY_REFERENCE.dashPx, MODIFY_REFERENCE.gapPx]
  const candidate = SKETCH_SESSION_STYLE.candidateWidthPx
  if (marks.hover)
    stroke(curvePoints(marks.hover), {
      color: marks.hover.modify ? blue : CLIP_MARKS.snap,
      widthPx: candidate,
    })
  for (const segment of marks.picked)
    stroke(curvePoints(segment), { color: blue, widthPx: candidate })
  for (const segment of marks.reference ?? []) {
    // Its dashed line past its ends only while `MODIFY_REFERENCE.extendReference` is on (ARX).
    const look = sketchReferenceLook(
      segment,
      (start, end) => pageReferenceExtension([start, end], marks.pageSize),
      extendReference,
    )
    if (look.line)
      stroke(look.line, { color: blue, widthPx: MODIFY_REFERENCE.lineWidthPx, dashPx: dash })
    stroke(curvePoints(segment), {
      color: blue,
      widthPx: look.dashed ? MODIFY_REFERENCE.lineWidthPx : MODIFY_REFERENCE.pickedWidthPx,
      ...(look.dashed ? { dashPx: dash } : {}),
    })
  }
  for (const segment of marks.result ?? [])
    stroke(curvePoints(segment), {
      color: blue,
      widthPx: MODIFY_REFERENCE.lineWidthPx,
      dashPx: dash,
    })
  for (const [a, b] of marks.lines)
    stroke([a, b], {
      color: CLIP_MARKS.sketchEdit,
      widthPx: SKETCH_SESSION_STYLE.helperWidthPx,
      dashPx: SKETCH_SESSION_STYLE.helperDashPx,
      opacity: SKETCH_SESSION_STYLE.helperOpacity,
    })
  for (const [a, b] of marks.solid ?? [])
    stroke([a, b], { color: CLIP_MARKS.sketchEdit, widthPx: SKETCH_SESSION_STYLE.helperWidthPx })
  const { innerRadiusPx: inner, outerRadiusPx: outer } = ROUND_MARK_STYLE
  for (const point of marks.markers) {
    const at = applyAffine(toDevice, point)
    ctx.beginPath()
    ctx.arc(at.x, at.y, ((inner + outer) / 2) * dpr, 0, Math.PI * 2)
    ctx.fillStyle = SCENE_FIXED_COLORS.handleFill
    ctx.fill()
    ctx.strokeStyle = blue
    ctx.lineWidth = (outer - inner) * dpr
    ctx.stroke()
  }
}

/** A sketch line's move grip, or a moving node's halo, as `PdfToolOverlay` draws them on a page. */
function paintMoveGrip(
  { ctx, dpr }: BoardPaint,
  toDevice: Affine2,
  { at: point, state }: PdfToolMoveGrip,
): void {
  const look = PDF_MOVE_GRIP
  const at = applyAffine(toDevice, point)
  const disc = (radiusPx: number, color: string) => {
    ctx.beginPath()
    ctx.arc(at.x, at.y, radiusPx * dpr, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
  }
  if (state === 'active' || state === 'node') {
    ctx.globalAlpha = look.haloOpacity
    disc(look.haloPx, PDF_SKETCH_LOOK.selection)
  }
  ctx.globalAlpha = state === 'faint' ? look.faintOpacity : 1
  if (state !== 'node') {
    const paper = SCENE_FIXED_COLORS.handleFill
    disc(look.radiusPx + look.ringPx, paper)
    disc(
      look.radiusPx,
      state === 'hover' || state === 'active'
        ? PDF_SKETCH_LOOK.selectionHover
        : PDF_SKETCH_LOOK.selection,
    )
    ctx.strokeStyle = paper
    ctx.lineWidth = look.arrowWidthPx * dpr
    ctx.beginPath()
    PDF_MOVE_GRIP_ARROWS.forEach((p, i) => {
      const x = at.x + p.x * dpr
      const y = at.y + p.y * dpr
      if (i % 2) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    })
    ctx.stroke()
  }
  ctx.globalAlpha = 1
}

/**
 * The session's preview on the board: drafts, guides, point markers and badges' values (not with
 * `badges: false`: the PDF tools on the board show the HTML badges, `PdfToolBadges`).
 */
export function paintClipSketchPreview(
  paint: BoardPaint,
  toDevice: Affine2,
  preview: PdfToolPreview,
  drawer: MarkupBatchDrawer | null,
  /** `extendReference`: a fixed reference's dashed line past its ends (default the policy's, ARX). */
  options: { badges?: boolean; extendReference?: boolean } = {},
): void {
  const { ctx, dpr, colors } = paint
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  // A sketch session's light fills below its lines, each region even-odd.
  for (const fill of preview.fills ?? []) {
    ctx.globalAlpha = fill.opacity
    ctx.fillStyle = fill.color
    ctx.beginPath()
    for (const ring of fill.rings)
      ring.forEach((point, i) => {
        const p = applyAffine(toDevice, point)
        if (i === 0) ctx.moveTo(p.x, p.y)
        else ctx.lineTo(p.x, p.y)
      })
    ctx.fill('evenodd')
    ctx.globalAlpha = 1
  }
  if (preview.drafts.length)
    drawer
      ? paintMarkups(ctx, preview.drafts, toDevice, drawer)
      : paintMarkups(ctx, preview.drafts, toDevice)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  if (preview.modifyMarks)
    paintModifyMarks(
      paint,
      toDevice,
      preview.modifyMarks,
      options.extendReference ?? MODIFY_REFERENCE.extendReference,
    )
  // The live scale: `toDevice` is device px per page mm, and a zoom moves no pointer.
  const mmPerPixel = dpr / Math.hypot(toDevice[0], toDevice[1])
  const dimensionLines = pdfToolMeasurementSegments(pdfToolMeasurementsAt(preview, mmPerPixel))
  for (let i = 0; i + 1 < dimensionLines.length; i += 2)
    strokePolyline(paint, toDevice, [dimensionLines[i], dimensionLines[i + 1]], {
      color: CLIP_MARKS.measurement,
      widthPx: 1,
    })
  ctx.strokeStyle = colors.selection
  ctx.lineWidth = dpr
  ctx.setLineDash([4 * dpr, 3 * dpr])
  for (const guide of preview.guides) {
    const a = applyAffine(toDevice, guide.start)
    const b = applyAffine(toDevice, guide.end)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }
  ctx.setLineDash([])
  for (const marker of preview.markers) {
    const at = applyAffine(toDevice, marker.at)
    const sketch = sketchMarkerColor(marker)
    ctx.beginPath()
    ctx.arc(
      at.x,
      at.y,
      (marker.role === 'cursor' || marker.role === 'invalid' ? 5 : 3.5) * dpr,
      0,
      Math.PI * 2,
    )
    ctx.fillStyle = marker.role === 'invalid' ? colors.error : sketch ? '#ffffff' : colors.paper
    ctx.strokeStyle = sketch ?? (marker.role === 'cursor' ? colors.hover : colors.selection)
    ctx.lineWidth = 1.5 * dpr
    if (marker.role !== 'cursor') ctx.fill()
    ctx.stroke()
  }
  if (preview.travel)
    strokePolyline(paint, toDevice, [preview.travel.from, preview.travel.to], {
      color: CLIP_MARKS.measurement,
      widthPx: SKETCH_SESSION_STYLE.helperWidthPx,
      dashPx: [4, 3],
    })
  for (const grip of preview.moveGrips?.(mmPerPixel) ?? []) paintMoveGrip(paint, toDevice, grip)
  if (preview.marquee) paintMarquee(paint, toDevice, preview.marquee)
  if (options.badges === false) return void ctx.restore()
  ctx.font = `${11 * dpr}px system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const badge of preview.measurements) {
    const anchor = applyAffine(toDevice, badge.at)
    const at = {
      x: anchor.x + (badge.offsetPx?.x ?? 0) * dpr,
      y: anchor.y - (badge.offsetPx?.y ?? 0) * dpr,
    }
    const text =
      badge.kind === 'angle'
        ? `${badge.value.toFixed(1)}°`
        : badge.kind === 'factor'
          ? `× ${badge.value.toFixed(3)}`
          : `${badge.value.toFixed(1)} mm`
    const width = ctx.measureText(text).width + 8 * dpr
    ctx.fillStyle = colors.paper
    ctx.fillRect(at.x - width / 2, at.y - 8 * dpr, width, 16 * dpr)
    ctx.fillStyle = colors.caption
    ctx.fillText(text, at.x, at.y)
  }
  ctx.textAlign = 'left'
  ctx.restore()
}
