/**
 * What a running PDF markup tool draws over the pages (PDF-2 brief, P2-h): the markup as it would
 * be committed (the rubber band, drawn by the markup layer's own drawing so the preview is the
 * result), the placed points as round handles, the cursor with its snap glyph and the snap engine's
 * dashed guides (`SnapGuideLayerBase`, P2-e). A sketch session's preview adds its loops' light fill
 * below the drafts, its nodes as the builder's, its lines' move grips, and a minimum line width,
 * and its modify tool's marks and the dimension lines behind its badges, in the builder's finish.
 *
 * Mounted inside the page view's canvas (its tool preview slot, `P2-g`), in stack mm. Plan audit:
 * a narrower copy of the sketch overlay's drawing for the PDF, listed for later merging with
 * `SketchOverlay`.
 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { type Group, Matrix4 } from 'three'
import { PDF_SKETCH_LOOK, SKETCH_SESSION_STYLE } from '../../../config/editor-policy'
import { MarkupLayer, type MarkupHaloColors } from '../../markups/render/markup-layer'
import {
  drawMarkupBatch,
  type MarkupBatchDrawer,
  withMinLinePx,
} from '../../markups/render/markup-batch-drawing'
import { MARKUP_LAYER_RENDER_ORDER, MARKUP_LAYER_Z } from '../../markups/render/markup-layer'
import {
  type BatchItem,
  buildPageBatches,
  collectBatchItem,
} from '../../markups/render/batch-model'
import { PageBatchMesh } from '../../markups/render/batch-meshes'
import { affineMatrixElements, pageToStackAffine } from '../../markups/render/page-transform'
import { ringTriangles } from '../../markups/render/ring-triangles'
import { usePageAppearance } from '../../appearance/page-appearance-context'
import { pageMarkPalette, type PageMarkPalette } from '../../appearance/page-overlay-colors'
import { displayBatchItems } from '../../markups/render/display-items'
import { regionFilledParts } from '../../model/region'
import { Lines } from '../../../scene/primitives/lines'
import { noRaycast } from '../../../scene/primitives/no-raycast'
import { ZoomScaled } from '../../../scene/primitives/zoom-scaled'
import { SCENE_FIXED_COLORS } from '../../../scene/scene-theme'
import {
  SketchModifyMarks,
  type SketchModifyMarkPalette,
  sketchReferenceLook,
} from '../../../scene/primitives/sketch-modify-marks'
import { SnapGuideLayerBase } from '../../../scene/snap-guide-layer'
import type { SnapGuideLine, SnapMarker, SnapMarkerRole } from '../../../scene/snap-guide-model'
import type { CurveSegment } from '../../../geometry/sketch/curves'
import type { Point2 } from '../../../geometry/vec2'
import { pageReferenceExtension } from '../../edit/transform-marks'
import { usePdfPageScene } from '../../interaction/page-scene-context'
import { type PageSlot, type PageStack, pageToStack } from '../../view/page-layout'
import { PDF_MOVE_GRIP, PDF_MOVE_GRIP_ARROWS } from '../move-grip-look'
import {
  type PdfSketchModifyMarks,
  type PdfToolFill,
  type PdfToolMarker,
  pdfToolMeasurementSegments,
  pdfToolMeasurementsAt,
  type PdfToolPreview,
} from '../common'

/** Above the committed markups. */
const DRAFT_Z = MARKUP_LAYER_Z + 1
/** The fills: above the committed markups, below the drafts. */
const FILL_Z = MARKUP_LAYER_Z + 0.9
const MARK_Z = MARKUP_LAYER_Z + 2
/** After every committed markup of a large page. */
export const DRAFT_RENDER_ORDER = MARKUP_LAYER_RENDER_ORDER + 1_000_000
const FILL_RENDER_ORDER = DRAFT_RENDER_ORDER - 1_000
/**
 * A modify tool's marks and the badges' dimension lines: over the working chains, whatever their
 * batches' order, and under the grips (`PDF_PAGE_OVERLAY_ORDER`).
 */
export const MODIFY_MARK_RENDER_ORDER = DRAFT_RENDER_ORDER + 50_000

const NO_HALO: MarkupHaloColors = { hover: '#000000', selection: '#000000' }
const noLabel = () => null
const TRAVEL_DASH = { space: 'screen', pattern: [4, 3] } as const

/** How a preview marker draws: its role (colour) and shape in the snap layer. */
export function pdfToolSnapMarker(
  marker: PdfToolMarker,
): Pick<SnapMarker, 'role' | 'shape' | 'glyph'> {
  const handle = (role: SnapMarkerRole): Pick<SnapMarker, 'role' | 'shape'> => ({
    role,
    shape: 'handle',
  })
  switch (marker.role) {
    case 'vertex':
      return handle('start')
    case 'edit':
      return handle('edit')
    case 'selected':
      return handle('selected')
    case 'hovered':
      return handle('hover')
    case 'selected-hovered':
      return handle('selection-hover')
    case 'loose':
      return handle('invalid')
    case 'invalid':
      return { role: 'invalid', shape: 'dot' }
    case 'cursor':
      return marker.glyph
        ? { role: 'snapped', shape: 'dot', glyph: marker.glyph }
        : { role: 'free', shape: 'dot' }
  }
}

/** The batch items of the preview's fills: each region's filled parts (even-odd) in its paint. */
export function pdfToolFillItems(fills: readonly PdfToolFill[]): BatchItem[] {
  return fills.map((fill, index) =>
    collectBatchItem(`pdf-tool-fill:${index}`, (out) => {
      const parts = regionFilledParts(fill.rings)
      out.fill(
        parts.flatMap((part) =>
          ringTriangles(
            fill.rings[part.outer],
            part.holes.map((hole) => fill.rings[hole]),
          ),
        ),
        { color: fill.color, opacity: fill.opacity },
      )
    }),
  )
}

function PdfToolFills({ slot, fills }: { slot: PageSlot; fills: readonly PdfToolFill[] }) {
  const matrix = useMemo(
    () => new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), FILL_Z)),
    [slot],
  )
  const appearance = usePageAppearance(slot.pageId)
  const batches = useMemo(
    () => buildPageBatches(displayBatchItems(pdfToolFillItems(fills), appearance)),
    [fills, appearance],
  )
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name="pdf-tool-fills">
      {batches.batches.map((batch) => (
        <PageBatchMesh
          key={`${batch.level}|${batch.key}`}
          batch={batch}
          renderOrder={FILL_RENDER_ORDER + batch.order}
        />
      ))}
    </group>
  )
}

/**
 * The dashed line of a reference on the page; none for a curved one, one that misses the page, or
 * any while `MODIFY_REFERENCE.extendReference` is off (`extend`).
 */
const referenceExtension = (segment: CurveSegment, marks: PdfSketchModifyMarks, extend?: boolean) =>
  sketchReferenceLook(
    segment,
    (start, end) => pageReferenceExtension([start, end], marks.pageSize),
    extend,
  ).line

/**
 * The marks by role and count, for a browser spec (the canvas's `data-pdf-sketch-modify-marks`,
 * WebGL can't be read): `markers:1 lines:2 picked:1`, in this order, roles with none left out.
 * `extension` counts the references' dashed lines, which a curved reference doesn't have and none
 * has while `extend` (absent: `MODIFY_REFERENCE.extendReference`) is off.
 */
export function sketchModifyMarksReport(marks: PdfSketchModifyMarks, extend?: boolean): string {
  const reference = marks.reference ?? []
  const counts: [string, number][] = [
    ['hover', marks.hover ? 1 : 0],
    ['markers', marks.markers.length],
    ['lines', marks.lines.length],
    ['solid', marks.solid?.length ?? 0],
    ['picked', marks.picked.length],
    ['reference', reference.length],
    ['extension', reference.filter((segment) => referenceExtension(segment, marks, extend)).length],
    ['result', marks.result?.length ?? 0],
  ]
  return counts
    .filter(([, count]) => count > 0)
    .map(([role, count]) => `${role}:${count}`)
    .join(' ')
}

/** A modify tool's marks on the page, in the page's palette, reported on the canvas. */
function PdfSketchModifyLayer({
  slot,
  marks,
  palette,
}: {
  slot: PageSlot
  marks: PdfSketchModifyMarks
  palette: SketchModifyMarkPalette
}) {
  const { canvas } = usePdfPageScene()
  const report = sketchModifyMarksReport(marks)
  useEffect(() => {
    canvas.dataset.pdfSketchModifyMarks = report
    return () => {
      delete canvas.dataset.pdfSketchModifyMarks
    }
  }, [canvas, report])
  return (
    <SketchModifyMarks
      overlay={marks}
      hover={marks.hover}
      world={(point) => {
        const s = pageToStack(slot, point)
        return [s.x, s.y, MARK_Z]
      }}
      referenceLine={(start, end) => pageReferenceExtension([start, end], marks.pageSize)}
      palette={palette}
      renderOrder={MODIFY_MARK_RENDER_ORDER}
    />
  )
}

/** The badges' dimension lines, at the page scene's live scale: a zoom moves no pointer. */
function PdfToolBadgeLines({
  slot,
  preview,
  color,
}: {
  slot: PageSlot
  preview: PdfToolPreview
  color: string
}) {
  const { mmPerPixel } = usePdfPageScene()
  const points = useMemo(
    () =>
      pdfToolMeasurementSegments(pdfToolMeasurementsAt(preview, mmPerPixel)).map(
        (p): [number, number, number] => {
          const s = pageToStack(slot, p)
          return [s.x, s.y, MARK_Z]
        },
      ),
    [preview, slot, mmPerPixel],
  )
  return <Lines points={points} color={color} overlay renderOrder={MODIFY_MARK_RENDER_ORDER} />
}

/**
 * The loose-end ring after a refused Finish: about three times a node's handle, CSS px; its stroke;
 * one pulse's length and how far it swells.
 */
export const PDF_SKETCH_WARNING_RING = Object.freeze({
  radiusPx: 16,
  widthPx: 2,
  pulseMs: 1600,
  pulseScale: 0.18,
})

/** The ring's outline as segment pairs about its centre, `radius` stack mm. */
function ringSegments(radius: number, z: number): [number, number, number][] {
  const steps = 48
  const points: [number, number, number][] = []
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2
    const b = ((i + 1) / steps) * Math.PI * 2
    points.push([Math.cos(a) * radius, Math.sin(a) * radius, z])
    points.push([Math.cos(b) * radius, Math.sin(b) * radius, z])
  }
  return points
}

/**
 * Large hollow rings in the warning colour over the loose ends (SLP2), above the nodes, swelling
 * slowly (not with reduced motion); their count on the canvas (`data-pdf-sketch-loose-rings`) for a
 * browser spec.
 */
function PdfToolWarningRings({ slot, rings }: { slot: PageSlot; rings: readonly Point2[] }) {
  const { mmPerPixel, canvas } = usePdfPageScene()
  const { invalidate } = useThree()
  const look = PDF_SKETCH_WARNING_RING
  const segments = useMemo(() => ringSegments(look.radiusPx * mmPerPixel, 0), [look, mmPerPixel])
  const groups = useRef<(Group | null)[]>([])
  const still = useMemo(
    () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    [],
  )
  useEffect(() => {
    canvas.dataset.pdfSketchLooseRings = String(rings.length)
    return () => {
      delete canvas.dataset.pdfSketchLooseRings
    }
  }, [canvas, rings.length])
  useFrame(({ clock }) => {
    if (still) return
    const phase = ((clock.elapsedTime * 1000) % look.pulseMs) / look.pulseMs
    const scale = 1 + look.pulseScale * (0.5 - 0.5 * Math.cos(phase * Math.PI * 2))
    for (const group of groups.current) group?.scale.setScalar(scale)
    invalidate()
  })
  return (
    <group name="pdf-tool-warning-rings">
      {rings.map((at, index) => {
        const s = pageToStack(slot, at)
        return (
          <group
            key={index}
            position={[s.x, s.y, MARK_Z + 0.1]}
            ref={(group) => {
              groups.current[index] = group
            }}
          >
            <Lines
              points={segments}
              color={PDF_SKETCH_LOOK.warning}
              width={look.widthPx}
              overlay
              renderOrder={MODIFY_MARK_RENDER_ORDER + 100_000}
            />
          </group>
        )
      })}
    </group>
  )
}

const ARROW_POINTS = PDF_MOVE_GRIP_ARROWS.map((p): [number, number, number] => [p.x, p.y, 0])

/** Over the nodes and the drafts, so no line runs through a grip. */
const MOVE_GRIP_RENDER_ORDER = MODIFY_MARK_RENDER_ORDER + 200_000

function Disc({
  radius,
  color,
  opacity,
  order,
}: {
  radius: number
  color: string
  opacity: number
  order: number
}) {
  return (
    <mesh raycast={noRaycast} renderOrder={MOVE_GRIP_RENDER_ORDER + order}>
      <circleGeometry args={[radius, 32]} />
      <meshBasicMaterial
        color={color}
        opacity={opacity}
        transparent
        depthTest={false}
        depthWrite={false}
      />
    </mesh>
  )
}

/**
 * The session's move grips at the page scene's live scale, with their states on the canvas
 * (`data-pdf-sketch-move-grips`, `rest active`) for a browser spec.
 */
function PdfMoveGrips({
  slot,
  gripsAt,
  palette,
}: {
  slot: PageSlot
  gripsAt: NonNullable<PdfToolPreview['moveGrips']>
  palette: PageMarkPalette
}) {
  const { mmPerPixel, canvas } = usePdfPageScene()
  const grips = useMemo(() => gripsAt(mmPerPixel), [gripsAt, mmPerPixel])
  const report = grips.map((grip) => grip.state).join(' ')
  useEffect(() => {
    if (report) canvas.dataset.pdfSketchMoveGrips = report
    return () => {
      delete canvas.dataset.pdfSketchMoveGrips
    }
  }, [canvas, report])
  const look = PDF_MOVE_GRIP
  return grips.map(({ at, state }, index) => {
    const s = pageToStack(slot, at)
    const opacity = state === 'faint' ? look.faintOpacity : 1
    return (
      <ZoomScaled key={index} position={[s.x, s.y, MARK_Z + 0.2]}>
        {(state === 'active' || state === 'node') && (
          <Disc
            radius={look.haloPx}
            color={palette.selection}
            opacity={look.haloOpacity}
            order={0}
          />
        )}
        {state !== 'node' && (
          <>
            <Disc
              radius={look.radiusPx + look.ringPx}
              color={SCENE_FIXED_COLORS.handleFill}
              opacity={opacity}
              order={1}
            />
            <Disc
              radius={look.radiusPx}
              color={
                state === 'hover' || state === 'active' ? palette.selectionHover : palette.selection
              }
              opacity={opacity}
              order={2}
            />
            <Lines
              points={ARROW_POINTS}
              color={SCENE_FIXED_COLORS.handleFill}
              width={look.arrowWidthPx}
              opacity={opacity}
              overlay
              renderOrder={MOVE_GRIP_RENDER_ORDER + 3}
            />
          </>
        )}
      </ZoomScaled>
    )
  })
}

/** The way a sketch grip moved: dashed, in the measurement color. */
function PdfMoveTravel({
  slot,
  travel,
  color,
}: {
  slot: PageSlot
  travel: NonNullable<PdfToolPreview['travel']>
  color: string
}) {
  const points = useMemo(
    () =>
      [travel.from, travel.to].map((p): [number, number, number] => {
        const s = pageToStack(slot, p)
        return [s.x, s.y, MARK_Z]
      }),
    [slot, travel],
  )
  return (
    <Lines
      points={points}
      color={color}
      width={SKETCH_SESSION_STYLE.helperWidthPx}
      dash={TRAVEL_DASH}
      overlay
      renderOrder={MODIFY_MARK_RENDER_ORDER}
    />
  )
}

export interface PdfToolOverlayProps {
  preview: PdfToolPreview | null
  /** The page view's stack (the same the tool's context holds). */
  stack: PageStack
  /** Draws the drafts (`measurementDrawer(document)` for measurements). */
  drawMarkup?: MarkupBatchDrawer
  /** Acquired tracking points of the run (snap tracking): a `+` at each, on their page. */
  acquired?: {
    pageId: string
    points: readonly { x: number; y: number }[]
  } | null
}

export function PdfToolOverlay({ preview, stack, drawMarkup, acquired }: PdfToolOverlayProps) {
  const slot = preview ? stack.byId.get(preview.pageId) : undefined
  const appearance = usePageAppearance(preview?.pageId ?? '')
  const marks = useMemo(() => {
    if (!preview || !slot) return null
    const world = (p: { x: number; y: number }): [number, number, number] => {
      const s = pageToStack(slot, p)
      return [s.x, s.y, MARK_Z]
    }
    const markers: SnapMarker[] = preview.markers.map((marker) => ({
      at: world(marker.at),
      ...pdfToolSnapMarker(marker),
    }))
    const guides: SnapGuideLine[] = preview.guides.map((guide) => ({
      start: world(guide.start),
      end: world(guide.end),
      style: 'inference',
    }))
    const held = acquired && acquired.pageId === preview.pageId ? acquired.points.map(world) : []
    return { markers, guides, held }
  }, [preview, slot, acquired])
  // A sketch session's lines never thinner than the builder's session line.
  const minLinePx = preview?.minLinePx
  const draw = useMemo(
    () =>
      minLinePx ? withMinLinePx(drawMarkup ?? drawMarkupBatch, minLinePx) : (drawMarkup ?? null),
    [drawMarkup, minLinePx],
  )
  if (!preview || !slot || !marks) return null
  const palette = pageMarkPalette(appearance)
  return (
    <group name="pdf-tool-overlay">
      {preview.fills?.length ? <PdfToolFills slot={slot} fills={preview.fills} /> : null}
      {preview.drafts.length > 0 && (
        <MarkupLayer
          slot={slot}
          markups={preview.drafts}
          colors={NO_HALO}
          z={DRAFT_Z}
          renderOrder={DRAFT_RENDER_ORDER}
          {...(draw ? { drawMarkup: draw } : {})}
        />
      )}
      {preview.modifyMarks && (
        <PdfSketchModifyLayer slot={slot} marks={preview.modifyMarks} palette={palette} />
      )}
      {pdfToolMeasurementSegments(preview.measurements).length > 0 && (
        <PdfToolBadgeLines slot={slot} preview={preview} color={palette.measurement} />
      )}
      <SnapGuideLayerBase
        label={noLabel}
        markers={marks.markers}
        guides={marks.guides}
        acquired={marks.held}
        palette={palette}
        unlit
      />
      {preview.travel && (
        <PdfMoveTravel slot={slot} travel={preview.travel} color={palette.measurement} />
      )}
      {preview.moveGrips && (
        <PdfMoveGrips slot={slot} gripsAt={preview.moveGrips} palette={palette} />
      )}
      {preview.warningRings?.length ? (
        <PdfToolWarningRings slot={slot} rings={preview.warningRings} />
      ) : null}
    </group>
  )
}
