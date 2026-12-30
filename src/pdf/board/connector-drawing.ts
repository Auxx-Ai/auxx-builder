/**
 * Connectors painted on the board's canvas: the route in its style (width and dash in board mm, so
 * a board prints as it shows), its line ends, the edge an edge anchor names, the label at the
 * target end, and the selection's bend and leg handles.
 */
import { applyAffine, type Affine2 } from '../../geometry/affine2'
import type { ResolvedConnector } from '../../board/connectors'
import type { BoardLineEnd, BoardLineStyle, BoardPoint } from '../../board/model'

/** Sizes of a connector's drawing. */
export const CONNECTOR_LOOK = Object.freeze({
  /** A line never draws thinner than, device px. */
  minLinePx: 1,
  /** A line end's length: this many line widths, at least `endMinMm`. */
  endPerWidth: 6,
  endMinMm: 2.5,
  /** …and at least this many CSS px on screen. */
  endMinPx: 9,
  /** The label's text height on the board, mm, and at least this many CSS px on screen. */
  labelMm: 3,
  labelMinPx: 10,
  /** Hit distance to a connector's route and to its handles, CSS px. */
  hitPx: 6,
  handlePx: 7,
  /** Opacity of what a chain highlight dims (DB10). */
  dimmedAlpha: 0.25,
  /** The wider stroke under a hovered or selected connector, CSS px beyond its width. */
  haloPx: 6,
})

/** Dash lengths in line widths. */
/**
 * The board canvas's dash patterns, one table: a line style's (`style`, in line widths, so a board
 * prints as it shows) and the canvas's own outlines (CSS px; times the device pixel ratio).
 */
export const BOARD_DASHES = Object.freeze({
  style: {
    solid: [],
    dashed: [6, 3],
    dotted: [1, 2],
    'dash-dot': [6, 2, 1, 2],
  } as Readonly<Record<BoardLineStyle['dash'], readonly number[]>>,
  /** The Connector tool's line from its source to the pointer. */
  rubber: [6, 4] as readonly number[],
  /** The box around a hovered or selected annotation. */
  halo: [3, 2] as readonly number[],
  /** The selection marquee. */
  marquee: [4, 3] as readonly number[],
  /** A perimeter strip's line across the band at a turning corner. */
  turn: [4, 3] as readonly number[],
})

/** A dash pattern of `BOARD_DASHES` scaled to device px (`unit`: px per pattern unit). */
export const dashes = (pattern: readonly number[], unit: number): number[] =>
  pattern.map((dash) => dash * unit)

export interface ConnectorPaint {
  /** Board mm to device px. */
  toDevice: Affine2
  /** Device px per board mm. */
  pxPerMm: number
  /** Device px per CSS px. */
  dpr: number
  style: BoardLineStyle
  /** `selected` and `hovered` draw a halo in `haloColor`. */
  selected: boolean
  hovered: boolean
  haloColor: string
  dimmed: boolean
}

const device = (paint: ConnectorPaint, p: BoardPoint) => applyAffine(paint.toDevice, p)

/** Paints one connector. */
export function paintConnector(
  ctx: CanvasRenderingContext2D,
  connector: ResolvedConnector,
  paint: ConnectorPaint,
) {
  const { style, pxPerMm, dpr } = paint
  const width = Math.max(CONNECTOR_LOOK.minLinePx * dpr, style.widthMm * pxPerMm)
  const points = connector.points.map((p) => device(paint, p))
  ctx.save()
  ctx.globalAlpha = (paint.dimmed ? CONNECTOR_LOOK.dimmedAlpha : 1) * (style.opacity ?? 1)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'butt'
  const path = () => {
    ctx.beginPath()
    points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  }
  if (paint.selected || paint.hovered) {
    path()
    ctx.strokeStyle = paint.haloColor
    ctx.globalAlpha *= paint.selected ? 0.55 : 0.35
    ctx.lineWidth = width + CONNECTOR_LOOK.haloPx * dpr
    ctx.setLineDash([])
    ctx.stroke()
    ctx.globalAlpha = (paint.dimmed ? CONNECTOR_LOOK.dimmedAlpha : 1) * (style.opacity ?? 1)
  }
  // The edge an edge anchor names, drawn over its clip.
  if (connector.edge) {
    const [a, b] = connector.edge.map((p) => device(paint, p))
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.strokeStyle = style.color
    ctx.lineWidth = width * 2.5
    ctx.setLineDash([])
    ctx.stroke()
  }
  path()
  ctx.strokeStyle = style.color
  ctx.lineWidth = width
  ctx.setLineDash(dashes(BOARD_DASHES.style[style.dash], width))
  ctx.stroke()
  ctx.setLineDash([])
  const endLength = Math.max(
    CONNECTOR_LOOK.endMinMm * pxPerMm,
    CONNECTOR_LOOK.endMinPx * dpr,
    CONNECTOR_LOOK.endPerWidth * width,
  )
  if (points.length >= 2) {
    paintEnd(ctx, style.startEnd ?? 'none', points[0], points[1], endLength, width, style.color)
    paintEnd(
      ctx,
      style.endEnd ?? 'none',
      points[points.length - 1],
      points[points.length - 2],
      endLength,
      width,
      style.color,
    )
  }
  if (connector.label) paintLabel(ctx, connector, points, paint)
  ctx.restore()
}

/** A line end at `tip`, pointing away from `from`. */
function paintEnd(
  ctx: CanvasRenderingContext2D,
  end: BoardLineEnd,
  tip: BoardPoint,
  from: BoardPoint,
  length: number,
  width: number,
  color: string,
) {
  if (end === 'none') return
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x)
  const back = (distance: number, side: number) => ({
    x: tip.x - Math.cos(angle) * distance - Math.sin(angle) * side,
    y: tip.y - Math.sin(angle) * distance + Math.cos(angle) * side,
  })
  ctx.fillStyle = color
  ctx.strokeStyle = color
  ctx.lineWidth = width
  if (end === 'arrow' || end === 'open-arrow') {
    const a = back(length, length / 3)
    const b = back(length, -length / 3)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(tip.x, tip.y)
    ctx.lineTo(b.x, b.y)
    if (end === 'arrow') {
      ctx.closePath()
      ctx.fill()
    } else ctx.stroke()
  } else if (end === 'dot') {
    ctx.beginPath()
    ctx.arc(tip.x, tip.y, length / 4, 0, Math.PI * 2)
    ctx.fill()
  } else if (end === 'bar') {
    const a = back(0, length / 3)
    const b = back(0, -length / 3)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }
}

/** The label beside the target end, on the side away from the line. */
function paintLabel(
  ctx: CanvasRenderingContext2D,
  connector: ResolvedConnector,
  points: readonly BoardPoint[],
  paint: ConnectorPaint,
) {
  const tip = points[points.length - 1]
  const from = points[points.length - 2] ?? tip
  const size = Math.max(
    CONNECTOR_LOOK.labelMinPx * paint.dpr,
    CONNECTOR_LOOK.labelMm * paint.pxPerMm,
  )
  ctx.font = `600 ${size}px system-ui, sans-serif`
  const text = connector.label ?? ''
  const metrics = ctx.measureText(text)
  const dx = tip.x - from.x
  const dy = tip.y - from.y
  const length = Math.hypot(dx, dy) || 1
  // Back along the line from the tip, then aside: the label sits by the last leg, before the end.
  const along = Math.max(size * 1.2, Math.min(length / 2, metrics.width / 2 + size))
  const at = { x: tip.x - (dx / length) * along, y: tip.y - (dy / length) * along }
  const aside = size * 0.9
  const normal = { x: -dy / length, y: dx / length }
  // Above the line on screen (device Y down).
  const sign = normal.y > 0 ? -1 : 1
  const x = at.x + normal.x * aside * sign
  const y = at.y + normal.y * aside * sign
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = Math.max(2, size / 4)
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'
  ctx.strokeText(text, x, y)
  ctx.fillStyle = paint.style.color
  ctx.fillText(text, x, y)
}

/** The selected connector's handles: a square per bend, a small circle per leg's middle. */
export function paintConnectorHandles(
  ctx: CanvasRenderingContext2D,
  bends: readonly BoardPoint[],
  middles: readonly BoardPoint[],
  toDevice: Affine2,
  dpr: number,
  colors: { fill: string; stroke: string },
) {
  const half = (CONNECTOR_LOOK.handlePx / 2) * dpr
  ctx.save()
  ctx.lineWidth = 1.5 * dpr
  ctx.fillStyle = colors.fill
  ctx.strokeStyle = colors.stroke
  for (const bend of bends) {
    const p = applyAffine(toDevice, bend)
    ctx.fillRect(p.x - half, p.y - half, 2 * half, 2 * half)
    ctx.strokeRect(p.x - half, p.y - half, 2 * half, 2 * half)
  }
  for (const middle of middles) {
    const p = applyAffine(toDevice, middle)
    ctx.beginPath()
    ctx.arc(p.x, p.y, half * 0.7, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}
