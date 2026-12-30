/**
 * Painting perimeter strips on the board's canvas and in its export: the band's outline, a tick and
 * turn mark at each corner, each edge's length centred under its stretch of the band, the strip's
 * name and total length above it. Also the Perimeter strip tool's chain while it is being picked.
 */
import { type Affine2, applyAffine, multiplyAffine } from '../../geometry/affine2'
import type { BoardPoint, BoardStrip } from '../../board/model'
import { boardItemFrame } from '../../board/connectors'
import { stripCorners, stripEdges, stripSize } from '../../board/strips'
import { BOARD_DASHES, dashes } from './connector-drawing'

/** The look of strips. */
export const STRIP_LOOK = Object.freeze({
  line: '#1c7ed6',
  fill: 'rgba(28, 126, 214, 0.05)',
  text: '#1864ab',
  /** Edge labels, screen px (at least), and in board mm at printed size. */
  labelPx: 11,
  labelMm: 2.5,
  /** The corner ticks reach this far into the band, as a share of its height. */
  tickShare: 0.25,
})

export interface StripPaint {
  /** Board mm → device px. */
  toDevice: Affine2
  /** Device px per board mm. */
  pxPerMm: number
  dpr: number
  /** The edge labels (`stripEdgeLabels`) and the total, or null. */
  labels: readonly string[]
  total: string | null
  selected?: boolean
  hovered?: boolean
  selectionColor?: string
  hoverColor?: string
  /** The strip's placement now (a move's preview). */
  strip?: BoardStrip
}

/** Paints one strip. */
export function paintStrip(ctx: CanvasRenderingContext2D, item: BoardStrip, paint: StripPaint) {
  const strip = paint.strip ?? item
  const frame = boardItemFrame(strip)
  if (!frame) return
  const toDevice = multiplyAffine(paint.toDevice, frame.toBoard)
  const { length, height } = stripSize(strip)
  const color = strip.line?.color ?? STRIP_LOOK.line
  const own = (p: BoardPoint) => applyAffine(toDevice, p)
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  // The band.
  const corners = [
    { x: -length / 2, y: -height / 2 },
    { x: length / 2, y: -height / 2 },
    { x: length / 2, y: height / 2 },
    { x: -length / 2, y: height / 2 },
  ].map(own)
  ctx.beginPath()
  corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  ctx.closePath()
  ctx.fillStyle = STRIP_LOOK.fill
  ctx.fill()
  ctx.lineWidth = (paint.selected || paint.hovered ? 2 : 1.2) * paint.dpr
  ctx.strokeStyle = paint.selected
    ? (paint.selectionColor ?? color)
    : paint.hovered
      ? (paint.hoverColor ?? color)
      : color
  ctx.stroke()
  // Corners: a line across the band and the turn.
  const fontPx = Math.max(STRIP_LOOK.labelPx * paint.dpr, STRIP_LOOK.labelMm * paint.pxPerMm)
  ctx.font = `${fontPx}px system-ui, sans-serif`
  ctx.fillStyle = STRIP_LOOK.text
  ctx.strokeStyle = color
  ctx.lineWidth = paint.dpr
  ctx.textAlign = 'center'
  for (const corner of stripCorners(strip.chain, strip.closed)) {
    const x = corner.offset - length / 2
    const a = own({ x, y: -height / 2 })
    const b = own({ x, y: height / 2 })
    ctx.setLineDash(corner.turnDeg === null ? [] : dashes(BOARD_DASHES.turn, paint.dpr))
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
    ctx.setLineDash([])
    if (corner.turnDeg !== null && Math.abs(corner.turnDeg) > 0.5) {
      const at = own({ x, y: height / 2 })
      ctx.textBaseline = 'bottom'
      ctx.fillText(`${Math.round(Math.abs(corner.turnDeg))}°`, at.x, at.y - 2 * paint.dpr)
    }
  }
  // Edge lengths in the band, and the name with the total above it.
  ctx.textBaseline = 'middle'
  for (const edge of stripEdges(strip.chain, strip.closed)) {
    const label = paint.labels[edge.index]
    if (!label) continue
    const middle = own({ x: (edge.from + edge.to) / 2 - length / 2, y: 0 })
    const p = own({ x: edge.from, y: 0 })
    const q = own({ x: edge.to, y: 0 })
    const span = Math.hypot(q.x - p.x, q.y - p.y)
    ctx.fillText(label, middle.x, middle.y, Math.max(span - 4 * paint.dpr, 8 * paint.dpr))
  }
  const caption = [strip.name, paint.total].filter(Boolean).join(' · ')
  if (caption) {
    const left = own({ x: -length / 2, y: height / 2 })
    ctx.textAlign = 'left'
    ctx.textBaseline = 'bottom'
    ctx.fillText(caption, left.x, left.y - fontPx - 4 * paint.dpr)
  }
  ctx.restore()
}

/** The chain being picked with the Perimeter strip tool, board points and the pointer. */
export function paintStripDraft(
  ctx: CanvasRenderingContext2D,
  points: readonly BoardPoint[],
  pointer: BoardPoint | null,
  toDevice: Affine2,
  dpr: number,
) {
  if (!points.length) return
  const all = pointer ? [...points, pointer] : points
  const device = all.map((p) => applyAffine(toDevice, p))
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.strokeStyle = STRIP_LOOK.line
  ctx.lineWidth = 3 * dpr
  ctx.beginPath()
  device.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  ctx.stroke()
  ctx.fillStyle = STRIP_LOOK.line
  for (const p of device.slice(0, points.length)) {
    ctx.beginPath()
    ctx.arc(p.x, p.y, 3.5 * dpr, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}
