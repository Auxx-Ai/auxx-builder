/**
 * What a sketch session draws for a running modify tool (`SketchModifyOverlay`), in the builder's
 * sketch overlay and PDF's Edit sketch alike. Colors come from the scene theme, or from a `palette`
 * where the marks must match lines drawn in another palette (a PDF page's working chains). Loads no
 * design code: it is on the PDF route's allowed list (`scripts/check-pdf-chunk.mjs`).
 */
import { MODIFY_REFERENCE, SKETCH_SESSION_STYLE } from '../../config/editor-policy'
import type { Vec3 } from '../../editor/sketch/plane-types'
import type { SketchModifyOverlay } from '../../editor/sketch/modify-tools/overlay'
import { extendedSegment } from '../../geometry/extended-segment'
import type { CurveSegment } from '../../geometry/sketch/curves'
import type { Point2 } from '../../geometry/vec2'
import { RoundMark } from './round-mark'
import { useSceneTheme } from '../scene-theme'
import { displayCurvePoints } from '../sketch-style-core'
import { OverlayLine, type OverlayDash } from './overlay-line'

/** Screen-constant dashes of a modify tool's move line and reference ray. */
const MODIFY_DASH: OverlayDash = {
  space: 'screen',
  pattern: SKETCH_SESSION_STYLE.helperDashPx,
}

/** The dashes of a reference or result line: a fixed size on screen at any zoom. */
export const REFERENCE_DASH: OverlayDash = {
  space: 'screen',
  pattern: [MODIFY_REFERENCE.dashPx, MODIFY_REFERENCE.gapPx],
}

/** One polyline of a sketch session, over everything. */
export function SessionLine({
  points,
  color,
  width = SKETCH_SESSION_STYLE.lineWidthPx,
  opacity = 1,
  renderOrder = SESSION_LINE_ORDER,
  dash = null,
}: {
  points: Vec3[]
  color: string
  width?: number
  opacity?: number
  renderOrder?: number
  dash?: OverlayDash | null
}) {
  return (
    <OverlayLine
      positions={points.flat()}
      topology="strip"
      color={color}
      width={width}
      depth="overlay"
      dash={dash}
      opacity={opacity}
      renderOrder={renderOrder}
    />
  )
}

/**
 * The hovered segment a pick would take, along its curve when it has one. `modify` marks Align's
 * and Trim's candidates, in the selection color rather than Pick lines' green.
 */
export interface SketchModifyHover extends CurveSegment {
  modify?: boolean
  /** Tab-cycled chain/loop segments highlighted together in Pick lines / Pick walls. */
  chain?: readonly CurveSegment[]
}

/** The colors the marks read: blue for what is picked and produced, pink for helper lines. */
export type SketchModifyMarkPalette = Readonly<Record<'selection' | 'snap' | 'sketchEdit', string>>

/** The transparent-pass order of the lines, in the builder: over everything of the session. */
const SESSION_LINE_ORDER = 34

/** How a fixed reference (Align's target, Trim Single's boundary) of a sketch session draws. */
export interface SketchReferenceLook {
  /** The dashed line past its ends; null: none. */
  line: [Point2, Point2] | null
  /** The reference itself dashed (a curved one with the extension shown), else solid. */
  dashed: boolean
}

/**
 * The one reading of `MODIFY_REFERENCE.extendReference` for sketch sessions, Edit sketch and board
 * clips (ARX): on, a straight reference on the dashed line `lineOf` gives and a curved one dashed
 * itself; off, the picked part only, solid.
 */
export function sketchReferenceLook(
  segment: CurveSegment,
  lineOf: (start: Point2, end: Point2) => [Point2, Point2] | null,
  extend: boolean = MODIFY_REFERENCE.extendReference,
): SketchReferenceLook {
  if (!extend) return { line: null, dashed: false }
  if (segment.curve) return { line: null, dashed: true }
  return { line: lineOf(segment.start, segment.end), dashed: false }
}

interface SketchModifyMarksBaseProps {
  overlay: SketchModifyOverlay | null | undefined
  hover: SketchModifyHover | null | undefined
  /** A point of the sketch in the scene: the sketch plane in the builder, the stack on a page. */
  world: (point: Point2) => [number, number, number]
  /** Absent: the scene theme. */
  palette?: SketchModifyMarkPalette | undefined
  /** The transparent-pass order of every mark; absent: the builder's. */
  renderOrder?: number | undefined
  /** Whether a reference shows its dashed line; absent: `MODIFY_REFERENCE.extendReference`. */
  extendReference?: boolean | undefined
}

/** Where a straight reference's dashed line runs: a reach past each end, or the host's own line. */
export type SketchModifyMarksProps = SketchModifyMarksBaseProps &
  (
    | { referenceReachMm: number; referenceLine?: undefined }
    | {
        referenceLine: (start: Point2, end: Point2) => [Point2, Point2] | null
        referenceReachMm?: undefined
      }
  )

/**
 * The hovered pick, the first pick, the reference (with its dashed line while
 * `MODIFY_REFERENCE.extendReference` is on), the dashed result (Align,
 * Trim, Offset), the dashed and solid helper lines and the base point's handle.
 */
export function SketchModifyMarks({
  overlay,
  hover,
  world,
  referenceReachMm,
  referenceLine,
  palette: givenPalette,
  renderOrder,
  extendReference,
}: SketchModifyMarksProps) {
  const theme = useSceneTheme()
  const palette = givenPalette ?? theme
  const order = renderOrder ?? SESSION_LINE_ORDER
  return (
    <>
      {hover &&
        (hover.chain?.length ? (
          hover.chain.map((segment, index) => (
            <SessionLine
              key={`hover-chain:${index}`}
              points={[segment.start, ...displayCurvePoints(segment)].map(world)}
              color={hover.modify ? palette.selection : palette.snap}
              width={SKETCH_SESSION_STYLE.candidateWidthPx}
              renderOrder={order}
            />
          ))
        ) : (
          <SessionLine
            points={[hover.start, ...displayCurvePoints(hover)].map(world)}
            color={hover.modify ? palette.selection : palette.snap}
            width={SKETCH_SESSION_STYLE.candidateWidthPx}
            renderOrder={order}
          />
        ))}
      {overlay?.picked.map((segment, index) => (
        <SessionLine
          key={`modify-pick:${index}`}
          points={[segment.start, ...displayCurvePoints(segment)].map(world)}
          color={palette.selection}
          width={SKETCH_SESSION_STYLE.candidateWidthPx}
          renderOrder={order}
        />
      ))}
      {overlay?.reference?.map((segment, index) => {
        const look = sketchReferenceLook(
          segment,
          (start, end) =>
            referenceLine
              ? referenceLine(start, end)
              : extendedSegment(start, end, referenceReachMm ?? 0),
          extendReference,
        )
        return (
          <group key={`modify-reference:${index}`}>
            {look.line && (
              <SessionLine
                points={look.line.map(world)}
                color={palette.selection}
                width={MODIFY_REFERENCE.lineWidthPx}
                dash={REFERENCE_DASH}
                renderOrder={order}
              />
            )}
            <SessionLine
              points={[segment.start, ...displayCurvePoints(segment)].map(world)}
              color={palette.selection}
              width={look.dashed ? MODIFY_REFERENCE.lineWidthPx : MODIFY_REFERENCE.pickedWidthPx}
              dash={look.dashed ? REFERENCE_DASH : null}
              renderOrder={order}
            />
          </group>
        )
      })}
      {overlay?.result?.map((segment, index) => (
        <SessionLine
          key={`modify-result:${index}`}
          points={[segment.start, ...displayCurvePoints(segment)].map(world)}
          color={palette.selection}
          width={MODIFY_REFERENCE.lineWidthPx}
          dash={REFERENCE_DASH}
          renderOrder={order}
        />
      ))}
      {overlay && overlay.lines.length > 0 && (
        <OverlayLine
          positions={overlay.lines.flatMap(([a, b]) => [...world(a), ...world(b)])}
          topology="segments"
          color={palette.sketchEdit}
          width={SKETCH_SESSION_STYLE.helperWidthPx}
          depth="overlay"
          dash={MODIFY_DASH}
          opacity={SKETCH_SESSION_STYLE.helperOpacity}
          renderOrder={order}
        />
      )}
      {overlay?.solid && overlay.solid.length > 0 && (
        <OverlayLine
          positions={overlay.solid.flatMap(([a, b]) => [...world(a), ...world(b)])}
          topology="segments"
          color={palette.sketchEdit}
          width={SKETCH_SESSION_STYLE.helperWidthPx}
          depth="overlay"
          renderOrder={order}
        />
      )}
      {overlay?.markers.map((point, index) => (
        <group key={`modify-marker:${index}`} position={world(point)}>
          <RoundMark color={palette.selection} renderOrder={renderOrder} />
        </group>
      ))}
    </>
  )
}
