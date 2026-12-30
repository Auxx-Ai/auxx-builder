/**
 * The snap glyph at the cursor and the snap engine's dashed guides while a grip is dragged or a
 * modify tool picks a point (editing shows the helpers drawing shows), drawn as the tool overlay
 * draws them (`SnapGuideLayerBase`, `src/pdf/tools/host/pdf-tool-overlay.tsx`). With `own`: the own
 * snap points of the moved markups as small square markers on the preview, hollow, the one that
 * snapped filled, and a picked base point or origin (`anchor`) as a filled marker. Page mm on one
 * page slot, in stack mm.
 */
import { useMemo } from 'react'
import { PDF_EDIT_SNAP } from '../../config/pdf-policy'
import type { SnapGlyph } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import { noRaycast } from '../../scene/primitives/no-raycast'
import { ZoomScaled } from '../../scene/primitives/zoom-scaled'
import { SCENE_FIXED_COLORS, useSceneTheme } from '../../scene/scene-theme'
import { SnapGuideLayerBase } from '../../scene/snap-guide-layer'
import type { SnapGuideLine, SnapMarker } from '../../scene/snap-guide-model'
import { MARKUP_LAYER_Z } from '../markups/render/markup-layer'
import type { PdfMovingSnapResult, PdfPointSnapResult } from '../snap/provider'
import { type PageSlot, pageToStack } from '../view/page-layout'

/** An own snap point of the moved markups, where the preview has it. */
export interface PdfOwnMark {
  point: Point2
  /** It snapped or aligned: drawn filled. */
  active?: boolean
}

/** What one snapped point shows. */
export interface PdfSnapMarksState {
  point: Point2
  glyph: SnapGlyph | null
  guides: readonly { start: Point2; end: Point2 }[]
  /** The own points of the moved markups (hollow markers, the snapped one filled). */
  own?: readonly PdfOwnMark[]
  /** A picked base point or origin: a filled marker that stays until the tool ends. */
  anchor?: Point2 | null
  /** False: no filled marker at the anchor, since the tool draws its own mark there (Rotate's cross). */
  anchorSquare?: boolean
  /** The glyph the anchor was picked with (drawn around it), or null. */
  anchorGlyph?: SnapGlyph | null
  /** Acquired tracking points of the run (snap tracking): a `+` at each. */
  acquired?: readonly Point2[]
}

/** The marks of a point snap's result. */
export const snapMarksOf = (result: PdfPointSnapResult): PdfSnapMarksState => ({
  point: result.point,
  glyph: result.glyph ?? null,
  guides: result.guides ?? [],
})

/**
 * The marks of a move snapped by its own points: the glyph where the winning point landed, the
 * guides and every own point. `cursor`: the point the marks report as theirs when nothing snapped.
 */
export const movingSnapMarksOf = (
  result: PdfMovingSnapResult,
  cursor: Point2,
): PdfSnapMarksState => ({
  point: result.point ?? cursor,
  glyph: result.glyph,
  guides: result.guides,
  // The pressed spot of a markup without own points (a text markup) is no marker.
  own: result.own
    .filter((own) => own.key !== 'press')
    .map((own) => ({ point: own.point, active: own.active })),
})

/** Where a tool's marks lie in the stack scene, above the previewed markups. */
export const MARK_Z = MARKUP_LAYER_Z + 2
/** No chip on a mark. */
export const noLabel = () => null
const FLAT = { transparent: true, depthTest: false, depthWrite: false } as const

/** A square own-point marker of `PDF_EDIT_SNAP.ownMarkerPx`, hollow or filled, at any zoom. */
function OwnPointMark({
  at,
  filled,
  color,
}: {
  at: [number, number, number]
  filled: boolean
  color: string
}) {
  const side = PDF_EDIT_SNAP.ownMarkerPx
  const inner = side - 2 * PDF_EDIT_SNAP.ownMarkerStrokePx
  return (
    <ZoomScaled position={at} axes="xy" userData={{ pdfOwnPoint: filled ? 'active' : 'idle' }}>
      <mesh raycast={noRaycast} renderOrder={26}>
        <planeGeometry args={[side, side]} />
        <meshBasicMaterial color={color} {...FLAT} />
      </mesh>
      {!filled && (
        <mesh raycast={noRaycast} renderOrder={27}>
          <planeGeometry args={[inner, inner]} />
          <meshBasicMaterial color={SCENE_FIXED_COLORS.handleFill} {...FLAT} />
        </mesh>
      )}
    </ZoomScaled>
  )
}

export function PdfSnapMarks({ slot, marks }: { slot: PageSlot; marks: PdfSnapMarksState | null }) {
  const palette = useSceneTheme()
  const drawn = useMemo(() => {
    if (!marks) return null
    const world = (p: Point2): [number, number, number] => {
      const s = pageToStack(slot, p)
      return [s.x, s.y, MARK_Z]
    }
    const markers: SnapMarker[] = [
      ...(marks.anchor && marks.anchorGlyph
        ? [
            {
              at: world(marks.anchor),
              role: 'snapped',
              shape: 'dot',
              glyph: marks.anchorGlyph,
            } satisfies SnapMarker,
          ]
        : []),
      ...(marks.glyph
        ? [
            {
              at: world(marks.point),
              role: 'snapped',
              shape: 'dot',
              glyph: marks.glyph,
            } satisfies SnapMarker,
          ]
        : []),
    ]
    const guides: SnapGuideLine[] = marks.guides.map((guide) => ({
      start: world(guide.start),
      end: world(guide.end),
      style: 'inference',
    }))
    const own = [
      ...(marks.own ?? []).map((mark) => ({ at: world(mark.point), filled: !!mark.active })),
      ...(marks.anchor && marks.anchorSquare !== false
        ? [{ at: world(marks.anchor), filled: true }]
        : []),
    ]
    const acquired = (marks.acquired ?? []).map(world)
    return markers.length || guides.length || own.length || acquired.length
      ? { markers, guides, own, acquired }
      : null
  }, [slot, marks])
  if (!drawn) return null
  return (
    <>
      {drawn.own.map((mark, i) => (
        <OwnPointMark key={`own:${i}`} at={mark.at} filled={mark.filled} color={palette.snap} />
      ))}
      <SnapGuideLayerBase
        label={noLabel}
        markers={drawn.markers}
        guides={drawn.guides}
        acquired={drawn.acquired}
        unlit
      />
    </>
  )
}
