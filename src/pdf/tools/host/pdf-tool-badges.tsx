/**
 * The live length, angle, width and height badges of a running PDF markup tool (PDF-2 brief, P2-h),
 * drawn by the shared `MeasurementBadgeInputs` with the PDF document's `MeasurementContext` (P2-d).
 * A typed value goes to the tool as a `typed` event: Enter places (`commit`), Tab and leaving the
 * badge hold it. Mounted over the page view's canvas, in the same positioned box.
 *
 * Lengths come from the tool in paper mm and show and read in the calibration under each badge
 * (`pdfBadgeValue`, A1): a typed real length reaches the tool in paper mm.
 *
 * The badges stand at the cursor, so at a low zoom they cover the next point to click. They let
 * the pointer through to the canvas until one is being typed into (typing or Enter on the canvas
 * opens it, as in the builder): a wrapper without a box sets `pointer-events: none`, inherited by
 * the badges, and gives them the pointer back while focus is inside.
 */
import { useEffect, useMemo, useState } from 'react'
import type { BadgeAnchor } from '../../../editor/badge-anchors'
import type { Point2 } from '../../../geometry/vec2'
import type { CanvasMeasurement } from '../../../editor/measurement-types'
import { MeasurementBadgeInputs } from '../../../ui/measurement-badge-inputs'
import type { MeasurementContext } from '../../../ui/measurement-field'
import type { PdfDocument } from '../../model/document'
import { cssPxPerMm, type PageStack, pageToStack, type ViewportSize } from '../../view/page-layout'
import type { PdfCamera } from '../../workspace/contracts'
import { type PdfToolEvent, type PdfToolPreview, pdfToolMeasurementsAt } from '../common'
import { type PdfBadgeValue, pdfBadgeValue } from './badge-values'
import { PdfMoveAxisChip } from './pdf-move-axis-chip'

export interface PdfToolBadgesProps {
  /** What the badges read of a running tool: a whole markup's Move gives only these. */
  preview: Pick<PdfToolPreview, 'pageId' | 'measurements' | 'moveAxis'> | null
  stack: PageStack
  camera: PdfCamera
  viewport: ViewportSize
  canvas: HTMLCanvasElement | null
  /** The open PDF document's display units and revision. */
  context: MeasurementContext
  /** The open PDF document: its calibrations scale the lengths. */
  document: PdfDocument
  send(event: PdfToolEvent): void
  /** Whether Tab on the canvas opens the first badge; default yes. False: the host routes it. */
  canvasTab?: boolean
}

const BADGE_ID = 'pdf-tool:'

export function PdfToolBadges(props: PdfToolBadgesProps) {
  const { preview, stack, camera, viewport } = props
  const [typing, setTyping] = useState(false)
  const { document } = props
  const { measurements, anchors, values, axisAt } = useMemo(() => {
    const values = new Map<string, PdfBadgeValue>()
    const slot = preview ? stack.byId.get(preview.pageId) : undefined
    if (!preview || !slot) return { measurements: [], anchors: [], values, axisAt: null }
    const scale = cssPxPerMm(camera.zoom)
    const measurements: CanvasMeasurement[] = []
    const anchors: BadgeAnchor[] = []
    /** A page point in the view, CSS px from its top left, `offset` px right and up of it. */
    const place = (at: Point2, offset: Point2 = { x: 0, y: 0 }) => {
      const s = pageToStack(slot, at)
      return {
        x: (s.x - camera.pan.x) * scale + viewport.width / 2 + offset.x,
        y: viewport.height / 2 - (s.y - camera.pan.y) * scale - offset.y,
      }
    }
    for (const m of pdfToolMeasurementsAt(preview, 1 / scale)) {
      const s = pageToStack(slot, m.at)
      const id = `${BADGE_ID}${m.field}`
      const value = pdfBadgeValue(m, document, preview.pageId)
      values.set(id, value)
      const { x, y } = place(m.at, m.offsetPx)
      measurements.push({
        id,
        field: m.field,
        label: m.label,
        kind: m.kind,
        ...value.shown,
        anchor: [s.x, s.y, 0],
        ...(m.kind === 'length' ? { minimum: 0 } : {}),
        ...(m.locked ? { locked: true } : {}),
        ...(m.readOnly ? { readOnly: true } : {}),
      })
      anchors.push({
        id,
        x,
        y,
        visible: x >= 0 && y >= 0 && x <= viewport.width && y <= viewport.height,
      })
    }
    const axis = preview.moveAxis
    return { measurements, anchors, values, axisAt: axis ? place(axis.at, axis.offsetPx) : null }
  }, [preview, stack, camera, viewport, document])
  // Unmounted with focus inside sends no blur.
  useEffect(() => {
    if (!measurements.length) setTyping(false)
  }, [measurements.length])
  if (!measurements.length) return null
  return (
    <div
      data-pdf-tool-badges=""
      style={{ display: 'contents', pointerEvents: typing ? undefined : 'none' }}
      onFocus={() => setTyping(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTyping(false)
      }}
    >
      <MeasurementBadgeInputs
        context={props.context}
        measurements={measurements}
        anchors={anchors}
        canvas={props.canvas}
        creation
        {...(props.canvasTab !== undefined ? { canvasTab: props.canvasTab } : {})}
        apply={(measurement, value, _revision, reason) => {
          props.send({
            type: 'typed',
            input: {
              field: measurement.field ?? null,
              value: values.get(measurement.id)?.toTool(value) ?? value,
              commit: reason === 'enter',
            },
          })
          return null
        }}
        unlock={(measurement) =>
          props.send({
            type: 'typed',
            input: { field: measurement.field ?? null, value: null },
          })
        }
        cancel={() => props.send({ type: 'typed', input: { field: null, value: null } })}
      />
      {preview?.moveAxis && axisAt && (
        <PdfMoveAxisChip
          axis={preview.moveAxis}
          at={axisAt}
          choose={(value) =>
            props.send({ type: 'typed', input: { field: preview.moveAxis!.field, value } })
          }
        />
      )}
    </div>
  )
}
