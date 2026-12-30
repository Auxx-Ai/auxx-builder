/**
 * The text grip of a selected markup's label: one grip beside the label of a dimension, an Area, a
 * Perimeter, a Linear, a Count or a zone, just before its start so it never covers the text, drawn
 * as every markup's grips (PDF decision 14, `AnnotationGrips`). A drag moves the label (previewed),
 * snapping home near its default place (the offset cleared); the release saves one
 * `setLabelOffsetMutation` (one undo step). A press without a drag selects nothing new; a
 * double-click on the grip is passed to the canvas at the label's middle, so on a dimension it
 * opens the value editor as a double-click on the text does (DE2). Locked markups have no grips
 * (`PdfMarkupGrips`). Plain markups (LB8) take the same grip.
 */
import { ownerWindow } from '../../app-windows/owner'
import { useMemo, useRef } from 'react'
import { HANDLE_STYLE } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'
import { AnnotationGrips } from '../../scene/primitives/annotation-grips'
import { setLabelOffsetMutation } from '../commands/label-position'
import type { PdfRunCommand } from '../inspector/run-command'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { resolveZoneLabel } from '../measure/label'
import { isMeasurementMarkup } from '../measure/scale'
import {
  type LabelBox,
  type LabelPlace,
  labelPoint,
  labelSnapHomeMm,
  snappedLabelOffset,
} from '../markups/label-place'
import {
  inMeasurementLabelBox,
  measurementLabelAnchor,
  measurementLabelPlace,
  measurementLook,
  measurementWholeLabelBox,
} from '../markups/render/measurements'
import { plainLabelBox, plainLabelLook, plainMarkupLabel } from '../markups/render/plain-labels'
import { isLabeledPlainMarkup, plainMarkupLabelPlace } from '../markups/plain-label-place'
import { MARKUP_LAYER_Z } from '../markups/render/markup-layer'
import { zoneLabelAt, zoneLabelBox, zoneLabelLook, zoneLabelPlace } from '../markups/render/zones'
import { type PdfDocument, pageRotationOf } from '../model/document'
import type { PdfLabelOffset } from '../model/label-text'
import type { PdfMarkup } from '../model/markup'
import { measureDimensionGrips } from '../tools/measure/dimension/grips'
import type { PdfCamera } from '../workspace/contracts'
import {
  type PageFrameOf,
  type PageSlot,
  type ViewportSize,
  pageToStack,
  stackToScreen,
} from '../view/page-layout'
import { pageSketchPlane } from './page-plane'

/**
 * A label grip within this many screen pixels of one of the markup's own grips (a small label on
 * its dimension line, zoomed out) is pushed this far past it, away from it.
 */
const CROWDED_PX = 12

type LabelGripKey = 'label'

/** Where a markup's label stands and what moving it reads. */
interface LabelGripTarget {
  place: LabelPlace
  box: LabelBox
  /** The point the label's offset places (its anchor); the box is drawn from it. */
  anchor: Point2
  textHeightMm: number
}

/** The label of `markup` that a text grip moves; null for kinds without one or an empty label. */
export function labelGripTarget(document: PdfDocument, markup: PdfMarkup): LabelGripTarget | null {
  if (isMeasurementMarkup(markup)) {
    const look = measurementLook(document, markup)
    const place = measurementLabelPlace(markup, look)
    const box = measurementWholeLabelBox(markup, look)
    const anchor = measurementLabelAnchor(markup, look)
    return place && box && anchor ? { place, box, anchor, textHeightMm: look.textHeightMm } : null
  }
  if (markup.kind === 'zone') {
    const place = zoneLabelPlace(markup)
    const box = zoneLabelBox(
      markup,
      resolveZoneLabel(document, markup).lines.join('\n'),
      pageRotationOf(document, markup.pageId),
    )
    const anchor = zoneLabelAt(markup)
    return place && box && anchor
      ? { place, box, anchor, textHeightMm: zoneLabelLook(markup).textHeightMm }
      : null
  }
  // Plain markups (LB8, LB21): the place of `plain-label-place.ts`, the box as drawn.
  const place = plainMarkupLabelPlace(markup)
  const placed = place && plainMarkupLabel(document, markup)
  if (!place || !placed) return null
  return {
    place,
    box: plainLabelBox(placed),
    anchor: labelPoint(place, markup.labelOffset),
    textHeightMm: plainLabelLook(markup).textHeightMm,
  }
}

/** Whether `markup` gets a text grip (`PdfMarkupGrips` mounts `PdfLabelGripSet` for it). */
export const takesLabelGrip = (markup: PdfMarkup): boolean =>
  isMeasurementMarkup(markup) || markup.kind === 'zone' || isLabeledPlainMarkup(markup)

/**
 * The text grip's own place, off the text: a text height before the start of the label's box along
 * its direction, at its middle, as the T button stands past its end (`labelButtonPlace`).
 */
export function labelGripHome({
  box,
  textHeightMm,
}: Pick<LabelGripTarget, 'box' | 'textHeightMm'>): Point2 {
  const back = box.halfWidthMm + textHeightMm
  return {
    x: box.center.x - Math.cos(box.rotationRad) * back,
    y: box.center.y - Math.sin(box.rotationRad) * back,
  }
}

/**
 * Where the text grip stands: at `labelGripHome`, or pushed clear of the markup's own grip nearest
 * it (`others`) when they would overlap on screen. The push goes straight away from that grip,
 * unless that lands on the text or another grip (the grip it clears may stand farther out than the
 * label's start): then back along the label, or to either side of it.
 */
export function labelGripPoint(
  target: LabelGripTarget,
  others: readonly Point2[],
  mmPerPixel: number,
): Point2 {
  const home = labelGripHome(target)
  const clear = CROWDED_PX * mmPerPixel
  const from = (point: Point2, to: Point2) => Math.hypot(to.x - point.x, to.y - point.y)
  let nearest: Point2 | null = null
  for (const other of others)
    if (from(other, home) < clear && (!nearest || from(other, home) < from(nearest, home)))
      nearest = other
  if (!nearest) return home
  const pivot = nearest
  const length = from(pivot, home)
  const r = target.box.rotationRad
  const up = { x: -Math.sin(r), y: Math.cos(r) }
  const ways = [
    // Straight on top of it: off along the label's up.
    length > 1e-9 ? { x: (home.x - pivot.x) / length, y: (home.y - pivot.y) / length } : up,
    { x: -Math.cos(r), y: -Math.sin(r) },
    up,
    { x: -up.x, y: -up.y },
  ]
  const spots = ways.map((way) => ({ x: pivot.x + way.x * clear, y: pivot.y + way.y * clear }))
  const pad = (HANDLE_STYLE.annotationSizePx / 2) * mmPerPixel
  const offText = spots.filter((spot) => !inMeasurementLabelBox(target.box, spot, pad))
  const free = offText.find((spot) => others.every((other) => from(other, spot) >= clear - 1e-6))
  return free ?? offText[0] ?? spots[0]
}

/**
 * The label's middle in client pixels. A double-click on the grip is passed to the canvas here: the
 * grip stands off the text, and the value editor's hit test (`dimension-value-edit.tsx`) reads the
 * text's box.
 */
export function labelCentreOnClient(
  target: Pick<LabelGripTarget, 'box'>,
  slot: PageFrameOf,
  view: { camera: PdfCamera; size: ViewportSize },
  canvasRect: { left: number; top: number },
): { clientX: number; clientY: number } {
  const at = stackToScreen(view.camera, view.size, pageToStack(slot, target.box.center))
  return { clientX: canvasRect.left + at.x, clientY: canvasRect.top + at.y }
}

/**
 * The offset a text grip standing at `grip` and dragged to `point` saves: the label moved by as
 * much as the grip, home (undefined) within the snap distance of its default place.
 */
export function draggedLabelOffset(
  target: LabelGripTarget,
  grip: Point2,
  point: Point2,
  mmPerPixel: number,
): PdfLabelOffset | undefined {
  const at = {
    x: target.anchor.x + point.x - grip.x,
    y: target.anchor.y + point.y - grip.y,
  }
  return snappedLabelOffset(target.place, at, labelSnapHomeMm(target.textHeightMm, mmPerPixel))
}

/** The points of a dimension's own grips (its line or arc grip may sit under a small label). */
const ownGripPoints = (document: PdfDocument, markup: PdfMarkup): Point2[] =>
  measureDimensionGrips(document, markup).map((grip) => grip.point)

export interface PdfLabelGripSetProps {
  markup: PdfMarkup
  slot: PageSlot
  document: PdfDocument
  run: PdfRunCommand
  onMessage?(message: string | null): void
  /** While dragging: the markup with its label moved (empty: none). */
  onPreview(markups: PdfMarkup[]): void
}

const PREVIEW_Z = MARKUP_LAYER_Z + 1

export function PdfLabelGripSet(props: PdfLabelGripSetProps) {
  const { markup, slot } = props
  const scene = usePdfPageScene()
  const plane = useMemo(() => pageSketchPlane(slot, PREVIEW_Z), [slot])
  const latest = useRef({ props, scene })
  latest.current = { props, scene }
  return (
    <AnnotationGrips<LabelGripKey, { offset: PdfLabelOffset | undefined }>
      id={markup.id}
      hook="pdf-label"
      plane={plane}
      // The label stands in the middle of its area: a wider hit would take the drags that move it.
      touchHitPx={26}
      grips={(mmPerPixel) => {
        const { document, markup: m } = latest.current.props
        const target = labelGripTarget(document, m)
        if (!target) return []
        const point = labelGripPoint(target, ownGripPoints(document, m), mmPerPixel)
        return [{ key: 'label', point, label: 'Move label', cursor: 'move' }]
      }}
      edit={(_key, point, pointer) => {
        const { document, markup: m } = latest.current.props
        const target = labelGripTarget(document, m)
        if (!target) return null
        const grip = labelGripPoint(target, ownGripPoints(document, m), pointer.mmPerPixel)
        return { offset: draggedLabelOffset(target, grip, point, pointer.mmPerPixel) }
      }}
      onPreview={(edit) => {
        const { props: p } = latest.current
        if (!edit) return p.onPreview([])
        const { labelOffset: _old, ...rest } = p.markup
        p.onPreview([(edit.offset ? { ...rest, labelOffset: edit.offset } : rest) as PdfMarkup])
      }}
      onCommit={(edit) => {
        const { props: p } = latest.current
        p.onMessage?.(
          p.run(setLabelOffsetMutation([{ id: p.markup.id, offset: edit.offset ?? null }])),
        )
      }}
      onDoubleClick={() => {
        // The value editor listens on the canvas (`dimension-value-edit.tsx`).
        const { props: p, scene: s } = latest.current
        const target = labelGripTarget(p.document, p.markup)
        if (!target) return
        s.canvas.dispatchEvent(
          new (ownerWindow(s.canvas).MouseEvent)('dblclick', {
            bubbles: true,
            cancelable: true,
            ...labelCentreOnClient(target, p.slot, s, s.canvas.getBoundingClientRect()),
          }),
        )
      }}
    />
  )
}
