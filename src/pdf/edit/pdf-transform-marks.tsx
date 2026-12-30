/**
 * The transform marks of a modify tool on whole markups: the shared cross, rays, arc and factor
 * line, a fixed reference's dashed extension (only with `MODIFY_REFERENCE.extendReference`),
 * Trim/Extend's and Align's dashed result (ARX); for Move, Copy, Array and a drawn Mirror axis the
 * Start dot (without its chip, TG6) and solid line, and the badges' dimension lines; for Move the
 * originals' dashed ghost. On one page slot in stack mm. A page takes its own look
 * (`pageMarkPalette`), and a turned page turns them.
 *
 * The screen-sized marks are computed here, from the live `mmPerPixel`: the page scene's context
 * changes with the live camera, so a zoom without a pointer move draws them again.
 */
import { useEffect, useMemo } from 'react'
import { MODIFY_REFERENCE, TRANSFORM_MARKS } from '../../config/editor-policy'
import { type TransformMarkInput, transformMarks } from '../../editor/transform-marks'
import type { Point2 } from '../../geometry/vec2'
import { Lines } from '../../scene/primitives/lines'
import { type OverlayDash, OverlayLine } from '../../scene/primitives/overlay-line'
import { REFERENCE_DASH, SessionLine } from '../../scene/primitives/sketch-modify-marks'
import { TransformMarkLines } from '../../scene/primitives/transform-marks'
import { SnapGuideLayerBase } from '../../scene/snap-guide-layer'
import { movePointGuides } from '../../scene/snap-guide-model'
import { usePageAppearance } from '../appearance/page-appearance-context'
import { pageMarkPalette } from '../appearance/page-overlay-colors'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { type PageSlot, pageToStack } from '../view/page-layout'
import { PDF_PAGE_OVERLAY_ORDER } from '../view/page-view'
import type { MoveOriginalLines } from './move-originals'
import { MARK_Z, noLabel } from './snap-marks'
import { lineMarkStart, pageReferenceExtension, pdfTransformMarkRoles } from './transform-marks'

/** Above every level of a previewed markup (which count up from `tool`), under the grips. */
const MARK_ORDER = PDF_PAGE_OVERLAY_ORDER.grips - 1
/** The moved markups' ghost: under the preview of where they go. */
const ORIGINALS_ORDER = PDF_PAGE_OVERLAY_ORDER.tool - 1
/** As the builder's ghost (`move-tool-overlay.tsx`). */
const ORIGINALS_OPACITY = 0.35
const ORIGINALS_DASH: OverlayDash = {
  space: 'screen',
  pattern: [TRANSFORM_MARKS.dashPx, TRANSFORM_MARKS.dashPx * 0.65],
}
const NO_POINTS: readonly Point2[] = Object.freeze([])
const NO_LINES: readonly (readonly Point2[])[] = Object.freeze([])

export function PdfTransformMarks({
  slot,
  input,
  reference,
  referenceColor,
  originals = null,
  dimensionLines = NO_POINTS,
  result = NO_LINES,
  extendReference = MODIFY_REFERENCE.extendReference,
}: {
  slot: PageSlot
  /** The rays' input with its pointer (`transformMarkInputAt`); null for a tool without them. */
  input: TransformMarkInput | null
  /** The fixed reference to extend (`MarkupModifyView.reference`); null for none. */
  reference: readonly [Point2, Point2] | null
  /** The extension's and the result's color: the solid reference it continues. */
  referenceColor: string
  /** Move's dashed ghost of the moved markups, in stack mm (`moveOriginalLines`); null for none. */
  originals?: MoveOriginalLines | null
  /** The canvas badges' dimension lines as segments, page mm (`pdfToolMeasurementSegments`). */
  dimensionLines?: readonly Point2[]
  /** Trim/Extend's and Align's dashed result, page mm (`MarkupModifyView.result`), in `referenceColor`. */
  result?: readonly (readonly Point2[])[]
  /** Whether `reference` is drawn extended, dashed (`MODIFY_REFERENCE.extendReference`). */
  extendReference?: boolean
}) {
  const { canvas, mmPerPixel } = usePdfPageScene()
  const palette = pageMarkPalette(usePageAppearance(slot.pageId))
  const marks = useMemo(
    () => (input ? transformMarks(input, mmPerPixel) : null),
    [input, mmPerPixel],
  )
  const extension = useMemo(
    () => (extendReference && reference ? pageReferenceExtension(reference, slot.pageSize) : null),
    [extendReference, reference, slot.pageSize],
  )
  const world = useMemo(
    () =>
      (point: Point2): [number, number, number] => {
        const stack = pageToStack(slot, point)
        return [stack.x, stack.y, MARK_Z]
      },
    [slot],
  )
  // What is drawn is in WebGL: the browser specs read it here (as `pdfModifyPreview`).
  const start = lineMarkStart(input)
  const startDot = useMemo(
    () =>
      start
        ? movePointGuides({ point: start, z: 0, key: 'base', label: 'Start' }, null, world).markers
        : null,
    [start, world],
  )
  const roles = pdfTransformMarkRoles(marks, extension, {
    originals: !!originals,
    dimension: dimensionLines.length > 0,
    start: !!startDot,
    result: result.length > 0,
  })
  useEffect(() => {
    if (!roles) return
    canvas.dataset.pdfTransformMarks = roles
    return () => {
      delete canvas.dataset.pdfTransformMarks
    }
  }, [canvas, roles])
  return (
    <>
      {originals && (
        <OverlayLine
          positions={originals.positions}
          lineDistances={originals.lineDistances}
          topology="segments"
          width="hairline"
          color={palette.moveGhost}
          opacity={ORIGINALS_OPACITY}
          dash={ORIGINALS_DASH}
          depth="overlay"
          transparent
          renderOrder={ORIGINALS_ORDER}
        />
      )}
      {extension && (
        <SessionLine
          points={extension.map(world)}
          color={referenceColor}
          width={MODIFY_REFERENCE.lineWidthPx}
          dash={REFERENCE_DASH}
          renderOrder={MARK_ORDER}
        />
      )}
      {result.map((points, index) => (
        <SessionLine
          key={`result:${index}`}
          points={points.map(world)}
          color={referenceColor}
          width={MODIFY_REFERENCE.lineWidthPx}
          dash={REFERENCE_DASH}
          renderOrder={MARK_ORDER}
        />
      ))}
      {marks && (
        <TransformMarkLines
          marks={marks}
          world={world}
          palette={palette}
          renderOrder={MARK_ORDER}
        />
      )}
      {dimensionLines.length > 0 && (
        <Lines
          points={dimensionLines.map(world)}
          color={palette.measurement}
          overlay
          renderOrder={MARK_ORDER}
        />
      )}
      {startDot && (
        <SnapGuideLayerBase
          label={noLabel}
          markers={startDot}
          palette={{ pick: palette.pick }}
          markerRenderOrder={MARK_ORDER}
          unlit
        />
      )}
    </>
  )
}
