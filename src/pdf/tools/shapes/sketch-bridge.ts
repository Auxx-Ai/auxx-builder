/**
 * The sketch engine's drawing tools on a PDF page (PDF-2 brief, P2-h): a page sample becomes a
 * `SketchPointer` in page mm, so Line and Rectangle of `src/editor/sketch` run unchanged with their
 * snapping, angle increment, typed values and rubber band; their output becomes markup geometry.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { SnapSketchPointer } from '../../../editor/sketch/chain-tool'
import type { SketchPointInference } from '../../../editor/sketch/sketch-inference'
import type { SketchTypedValues } from '../../../editor/sketch/tool-types'
import type { TypedInput } from '../../../shell/tools/hosted-tool-traits'
import type { PdfPagePointer, PdfToolMarker, PdfToolPreview } from '../common'

/** The sketch tools' pointer for a page sample. */
export function sketchPointerOf(pointer: PdfPagePointer): SnapSketchPointer {
  return {
    input: pointer.point,
    mmPerPixel: pointer.mmPerPixel,
    targets: pointer.targets,
    ...(pointer.snap ? { snap: pointer.snap } : {}),
    ...(pointer.acquired ? { acquired: pointer.acquired } : {}),
  }
}

/** Typed badge fields the shape tools take (`PdfToolMeasurement.field`). */
const TYPED_FIELDS: Readonly<Record<string, keyof SketchTypedValues>> = Object.freeze({
  length: 'lengthMm',
  angle: 'angleDegrees',
  width: 'widthMm',
  height: 'heightMm',
  // The Arc mode's height step: Height above, or Radius.
  radius: 'radiusMm',
})

/**
 * Held typed values with `input` applied; null when `input` is not a typed badge value. `field:
 * null` releases every value.
 */
export function typedValuesWith(
  held: SketchTypedValues,
  input: TypedInput,
): SketchTypedValues | null {
  if (input.field === null) return {}
  const key = TYPED_FIELDS[input.field]
  if (!key) return null
  const next = { ...held }
  if (input.value === null) delete next[key]
  else {
    const value = Number(input.value)
    if (!Number.isFinite(value)) return null
    next[key] = value
  }
  return next
}

/** The cursor marker and guides of a sketch inference. */
export function inferenceMarks(
  inference: SketchPointInference | null,
  live: Point2 | null,
): Pick<PdfToolPreview, 'guides'> & { cursor: PdfToolMarker | null } {
  if (!live) return { guides: [], cursor: null }
  return {
    guides: (inference?.guides ?? []).map((guide) => ({ start: guide.start, end: guide.end })),
    cursor: {
      at: live,
      role: 'cursor',
      glyph: inference?.glyph ?? null,
      targetKey: inference?.targetKey ?? null,
    },
  }
}
