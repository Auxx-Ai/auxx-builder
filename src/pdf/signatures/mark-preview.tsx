/**
 * A small picture of a signature mark: what the dialog's list, its fields and the action bar's
 * dropdown show of a saved signature. Vector art is an inline SVG in the ink color (a document
 * color, not a theme token); an image mark is its PNG. The caller sizes it with `className`; the
 * mark keeps its aspect inside.
 */
import { useMemo } from 'react'
import { markPreview } from './make/art'
import type { PdfSignatureMark } from './model'

export function SignatureMarkPreview({
  mark,
  color,
  className,
}: {
  mark: PdfSignatureMark
  /** The ink color of a drawn or typed mark, `#rrggbb`. */
  color: string
  className?: string
}) {
  const preview = useMemo(() => markPreview(mark), [mark])
  if (preview.kind === 'image')
    return (
      <img
        className={className}
        src={preview.dataUrl}
        alt=""
        draggable={false}
        style={{ objectFit: 'contain' }}
      />
    )
  const stroked = preview.art.paint === 'stroke'
  return (
    <svg
      className={className}
      viewBox={preview.viewBox}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      <path
        d={preview.d}
        fill={stroked ? 'none' : color}
        fillRule="nonzero"
        stroke={stroked ? color : 'none'}
        strokeWidth={preview.art.paint === 'stroke' ? preview.art.strokeWidth : 0}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
