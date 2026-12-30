/**
 * The small samples the line end pickers show beside each choice (`PdfFieldOption.sample`): a
 * line's Start and End drawn with the markups' own shape, and a dimension's end marks in the
 * canvas's proportions, with the option lists built on them for `LineEndPopover` and
 * `PdfSelectField`.
 */
import { lineEndShape } from '../markups/geometry/line-ends'
import { MEASURE_DRAWING } from '../markups/render/measurements'
import { PDF_LINE_ENDS, type PdfLineEnd } from '../model/markup'
import { PDF_MEASURE_END_MARKS, type PdfMeasureEndMark } from '../model/measurement'
import type { PdfFieldOption } from './fields'
import { LINE_END_LABELS } from './markup-fields'
import { END_MARK_LABELS } from './measurement-fields'

/** Which end of the line a sample shows: the shape stands at the left (`start`) or the right. */
export type PdfLineEndSide = 'start' | 'end'

const LINE_END_SAMPLE = { width: 28, height: 10, inset: 5, lineWidth: 1.2 }

/** A short line with `end` at its `side`, drawn with the markups' own shape (`lineEndShape`). */
export function LineEndSample({ end, side }: { end: PdfLineEnd; side: PdfLineEndSide }) {
  const { width, height, inset, lineWidth } = LINE_END_SAMPLE
  const y = height / 2
  const tip = { x: side === 'end' ? width - inset : inset, y }
  const from = { x: side === 'end' ? 1 : width - 1, y }
  const shape = lineEndShape(end, tip, from, lineWidth)
  const points = shape?.points.map((point) => `${point.x},${point.y}`).join(' ')
  return (
    <svg
      aria-hidden
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={lineWidth}
    >
      <line x1={from.x} y1={from.y} x2={tip.x} y2={tip.y} />
      {shape &&
        (shape.closed ? (
          <polygon points={points} fill={shape.filled ? 'currentColor' : 'none'} />
        ) : (
          <polyline points={points} />
        ))}
    </svg>
  )
}

/** The line ends as options, each with its sample at `side`. */
export const lineEndOptions = (side: PdfLineEndSide): PdfFieldOption<PdfLineEnd>[] =>
  PDF_LINE_ENDS.map((end) => ({
    value: end,
    label: LINE_END_LABELS[end],
    sample: <LineEndSample end={end} side={side} />,
  }))

const MEASURE_END_MARK_SAMPLE = { width: 28, height: 10, inset: 6, lineWidth: 1.2, arrow: 5 }

/**
 * A short dimension line with `mark` at its right end, drawn in the canvas's proportions
 * (`MEASURE_DRAWING`: a 45° tick, a narrow filled arrow, a dot).
 */
function MeasureEndMarkSample({ mark }: { mark: PdfMeasureEndMark }) {
  const { width, height, inset, lineWidth, arrow } = MEASURE_END_MARK_SAMPLE
  const y = height / 2
  const tip = width - inset
  const tick = ((arrow * MEASURE_DRAWING.tick) / MEASURE_DRAWING.arrow / 2) * Math.SQRT1_2
  const spread = arrow * Math.tan(MEASURE_DRAWING.arrowHalfAngleRad)
  return (
    <svg
      aria-hidden
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={lineWidth}
    >
      <line x1={1} y1={y} x2={tip} y2={y} />
      {mark === 'tick' && <line x1={tip - tick} y1={y + tick} x2={tip + tick} y2={y - tick} />}
      {mark === 'arrow' && (
        <polygon
          points={`${tip},${y} ${tip - arrow},${y - spread} ${tip - arrow},${y + spread}`}
          fill="currentColor"
          stroke="none"
        />
      )}
      {mark === 'dot' && (
        <circle
          cx={tip}
          cy={y}
          r={(arrow * MEASURE_DRAWING.dot) / MEASURE_DRAWING.arrow}
          fill="currentColor"
          stroke="none"
        />
      )}
    </svg>
  )
}

/** A dimension's end marks as options, each with its sample (`MeasureEndMarkSample`). */
export const measureEndMarkOptions = (): PdfFieldOption<PdfMeasureEndMark>[] =>
  PDF_MEASURE_END_MARKS.map((mark) => ({
    value: mark,
    label: END_MARK_LABELS[mark],
    sample: <MeasureEndMarkSample mark={mark} />,
  }))
