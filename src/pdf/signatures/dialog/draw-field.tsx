/**
 * Draw: the big field a signature is drawn in with a mouse, trackpad, pen or finger, over a
 * baseline guide, with Undo stroke, Clear and the Width. Pointer events with pointer capture, so a
 * stroke goes on when the pointer leaves the field; `touch-action: none`, so a finger draws instead
 * of scrolling the dialog; coalesced events where the browser has them, so a fast stroke keeps its
 * samples.
 *
 * Strokes are kept in the field's own pixels (`SIGNATURE_FIELD`), whatever size it has on screen.
 * The stroke being drawn is painted straight into its path (no render per sample), `pen` wide, the
 * width the saved art records. The caller makes the mark from each finished stroke.
 */
import { clamp } from '../../../units/numbers'
import { Eraser, Undo2 } from 'lucide-react'
import { type PointerEvent as ReactPointerEvent, useRef } from 'react'
import type { Point2 } from '../../../geometry/vec2'
import { Button } from '../../../ui/components/button'
import { RadioTab, RadioTabItem } from '../../../ui/components/radio-tab'
import { cn } from '../../../ui/lib/utils'
import { signaturePenWidthPx } from '../make/draw'
import { PDF_SIGNATURE_PEN_WIDTHS, type PdfSignaturePenWidth } from '../model'
import {
  SIGNATURE_FIELD,
  SIGNATURE_FIELD_BASELINE,
  SIGNATURE_PEN_WIDTH_LABELS,
  strokesSvgPath,
} from './model'
import { SIGNATURE_PAPER } from './parts'

const { width: FIELD_WIDTH, height: FIELD_HEIGHT } = SIGNATURE_FIELD

export function SignatureDrawField({
  label,
  strokes,
  penWidth,
  color,
  onStroke,
  onUndo,
  onClear,
  onPenWidth,
}: {
  /** The field's accessible name ("Signature drawing field"). */
  label: string
  strokes: readonly (readonly Point2[])[]
  penWidth: PdfSignaturePenWidth
  /** The ink color, `#rrggbb`. */
  color: string
  /** A finished stroke, in field pixels with y down (a tap is one point). */
  onStroke: (stroke: Point2[]) => void
  onUndo: () => void
  onClear: () => void
  onPenWidth: (width: PdfSignaturePenWidth) => void
}) {
  const live = useRef<SVGPathElement>(null)
  const drawing = useRef<{ pointerId: number; points: Point2[] } | null>(null)
  const pen = signaturePenWidthPx(penWidth, FIELD_HEIGHT)

  const sample = (
    points: Point2[],
    svg: SVGSVGElement,
    event: { clientX: number; clientY: number },
  ) => {
    const box = svg.getBoundingClientRect()
    if (!(box.width > 0) || !(box.height > 0)) return
    const point = {
      x: clamp(((event.clientX - box.left) * FIELD_WIDTH) / box.width, 0, FIELD_WIDTH),
      y: clamp(((event.clientY - box.top) * FIELD_HEIGHT) / box.height, 0, FIELD_HEIGHT),
    }
    const last = points.at(-1)
    if (!last || last.x !== point.x || last.y !== point.y) points.push(point)
  }
  const paint = (points: readonly Point2[]) =>
    live.current?.setAttribute('d', strokesSvgPath([points]))

  const start = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (drawing.current || (event.pointerType === 'mouse' && event.button !== 0)) return
    event.preventDefault()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // No capture (the pointer is gone already): the stroke ends where it leaves the field.
    }
    const points: Point2[] = []
    sample(points, event.currentTarget, event)
    drawing.current = { pointerId: event.pointerId, points }
    paint(points)
  }
  const move = (event: ReactPointerEvent<SVGSVGElement>) => {
    const stroke = drawing.current
    if (!stroke || stroke.pointerId !== event.pointerId) return
    const coalesced = event.nativeEvent.getCoalescedEvents?.() ?? []
    for (const each of coalesced.length ? coalesced : [event.nativeEvent])
      sample(stroke.points, event.currentTarget, each)
    paint(stroke.points)
  }
  const finish = (event: ReactPointerEvent<SVGSVGElement>) => {
    const stroke = drawing.current
    if (!stroke || stroke.pointerId !== event.pointerId) return
    drawing.current = null
    paint([])
    if (stroke.points.length) onStroke(stroke.points)
  }

  return (
    <div className="flex flex-col gap-2">
      <div
        className={cn('w-full overflow-hidden', SIGNATURE_PAPER)}
        style={{ aspectRatio: `${FIELD_WIDTH} / ${FIELD_HEIGHT}` }}
      >
        <svg
          data-testid="signature-draw-field"
          role="img"
          aria-label={label}
          viewBox={`0 0 ${FIELD_WIDTH} ${FIELD_HEIGHT}`}
          className="block size-full cursor-crosshair touch-none select-none"
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={finish}
          onPointerCancel={finish}
          onLostPointerCapture={finish}
        >
          <line
            x1={FIELD_WIDTH * 0.04}
            x2={FIELD_WIDTH * 0.96}
            y1={FIELD_HEIGHT * SIGNATURE_FIELD_BASELINE}
            y2={FIELD_HEIGHT * SIGNATURE_FIELD_BASELINE}
            className="text-neutral-300"
            stroke="currentColor"
            strokeWidth={1}
            strokeDasharray="6 4"
            vectorEffect="non-scaling-stroke"
          />
          <g
            fill="none"
            stroke={color}
            strokeWidth={pen}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d={strokesSvgPath(strokes)} />
            {/* The stroke being drawn: `paint` writes its `d`, React never does. */}
            <path ref={live} />
          </g>
        </svg>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          data-testid="signature-undo-stroke"
          disabled={!strokes.length}
          onClick={onUndo}
        >
          <Undo2 />
          Undo stroke
        </Button>
        <Button
          variant="ghost"
          size="sm"
          data-testid="signature-clear"
          disabled={!strokes.length}
          onClick={onClear}
        >
          <Eraser />
          Clear
        </Button>
        <span className="ms-auto text-xs text-primary-600">Width</span>
        <RadioTab
          size="sm"
          aria-label="Width"
          value={penWidth}
          onValueChange={(value) => onPenWidth(value as PdfSignaturePenWidth)}
        >
          {PDF_SIGNATURE_PEN_WIDTHS.map((width) => (
            <RadioTabItem key={width} value={width} data-testid={`signature-width-${width}`}>
              {SIGNATURE_PEN_WIDTH_LABELS[width]}
            </RadioTabItem>
          ))}
        </RadioTab>
      </div>
    </div>
  )
}
