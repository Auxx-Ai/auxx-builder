/**
 * Draws the transform tools' marks (`transformMarks`) for the builder and the PDF app: only the
 * mapping to the world and the palette differ between them. In `primitives/`, so it loads no design
 * code.
 */
import type { Point2 } from '../../geometry/vec2'
import type { TransformMarkColor, TransformMarks } from '../../editor/transform-marks'
import { Lines } from './lines'

type WorldPoint = [number, number, number]

export type TransformMarkPalette = Readonly<Record<TransformMarkColor, string>>

/** The marks' strokes, mapped through `world` and colored from `palette`. */
export function TransformMarkLines({
  marks,
  world,
  palette,
  renderOrder,
}: {
  marks: TransformMarks
  /** From the marks' 2D frame to the world (or the page's stack). */
  world: (point: Point2) => WorldPoint
  palette: TransformMarkPalette
  /** Above whatever the host draws on; absent = the editing aids' order. */
  renderOrder?: number
}) {
  return (
    <>
      {[...marks.crosses, ...marks.lines, ...marks.arcs].map((stroke) => (
        <Lines
          key={stroke.role}
          points={stroke.points.map((point) => world(point))}
          color={palette[stroke.color]}
          overlay
          {...(stroke.dashMm !== null ? { dashed: true, dashSize: stroke.dashMm } : {})}
          {...(renderOrder !== undefined ? { renderOrder } : {})}
        />
      ))}
    </>
  )
}
