/**
 * A drafting pattern's thumbnail (14 px, in `currentColor`): the pickers of the builder's regions,
 * materials and overrides and of the PDF app's fill patterns draw it. Reads only the shared pattern
 * module, so the PDF app may import it.
 */
import { useId } from 'react'
import { fillPatternThumbnail, type RegionFillPattern } from '../model/fill-patterns'

export function FillPatternPreview({ pattern }: { pattern: RegionFillPattern }) {
  const { lines, dots } = fillPatternThumbnail(pattern)
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 12 12" className="shrink-0">
      <defs>
        <clipPath id={`fill-preview-${pattern}`}>
          <rect width="12" height="12" />
        </clipPath>
      </defs>
      <g clipPath={`url(#fill-preview-${pattern})`} stroke="currentColor" strokeWidth="0.8">
        {pattern === 'solid' && <rect width="12" height="12" fill="currentColor" opacity="0.6" />}
        {lines.map(([x1, y1, x2, y2]) => (
          <line key={`${x1},${y1},${x2},${y2}`} x1={x1} y1={y1} x2={x2} y2={y2} />
        ))}
        {dots.map(([x, y]) => (
          <circle key={`${x},${y}`} cx={x} cy={y} r="0.8" fill="currentColor" stroke="none" />
        ))}
      </g>
      <rect
        width="11"
        height="11"
        x="0.5"
        y="0.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.6"
        opacity="0.5"
      />
    </svg>
  )
}

/**
 * A pattern's hatch over a swatch: the thumbnail's strokes in `color`, covering its positioned
 * parent (`absolute inset-0`), drawn over the fill of the PDF app's type and condition swatches.
 * Not the real spacing: a sample of the pattern.
 */
export function FillPatternOverlay({
  pattern,
  color,
  className,
}: {
  pattern: RegionFillPattern
  color: string
  className?: string
}) {
  const { lines, dots } = fillPatternThumbnail(pattern)
  const clip = `fill-overlay-${useId().replace(/:/g, '')}`
  return (
    <svg
      aria-hidden
      viewBox="0 0 12 12"
      preserveAspectRatio="xMidYMid slice"
      className={className ?? 'pointer-events-none absolute inset-0 size-full'}
      data-fill-pattern={pattern}
    >
      <defs>
        <clipPath id={clip}>
          <rect width="12" height="12" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`} stroke={color} strokeWidth="0.7">
        {pattern === 'solid' && <rect width="12" height="12" fill={color} />}
        {lines.map(([x1, y1, x2, y2]) => (
          <line key={`${x1},${y1},${x2},${y2}`} x1={x1} y1={y1} x2={x2} y2={y2} />
        ))}
        {dots.map(([x, y]) => (
          <circle key={`${x},${y}`} cx={x} cy={y} r="0.8" fill={color} stroke="none" />
        ))}
      </g>
    </svg>
  )
}

/**
 * None's thumbnail (14 px): the thumbnail's frame struck through in red from bottom-left to
 * top-right, the pickers' "no pattern".
 */
export function FillPatternNoneIcon() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 12 12" className="shrink-0">
      <rect
        width="11"
        height="11"
        x="0.5"
        y="0.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.6"
        opacity="0.5"
      />
      <line x1="0.5" y1="11.5" x2="11.5" y2="0.5" stroke="#ef4444" strokeWidth="1" />
    </svg>
  )
}
