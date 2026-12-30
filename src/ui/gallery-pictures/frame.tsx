/**
 * The frame every gallery picture draws in, and small helpers the drawings share. Kept apart from
 * `index.tsx` so the drawing files can use the frame without importing the registry that imports
 * them; `index.tsx` re-exports the frame and the size as the contract.
 */
import { useId, type ReactNode } from 'react'

/** Every picture's view box, in SVG units (3:2). */
export const GALLERY_PICTURE_SIZE = { width: 120, height: 80 } as const

/** The SVG wrapper every picture draws in: the view box, `aria-hidden`, theme colors. */
export function GalleryPictureFrame({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox={`0 0 ${GALLERY_PICTURE_SIZE.width} ${GALLERY_PICTURE_SIZE.height}`}
      aria-hidden
      focusable="false"
      className="gallery-picture"
    >
      {children}
    </svg>
  )
}

/**
 * An id for a `<pattern>` unique on the page (several tiles draw the same picture at once); React's
 * ids carry characters that `url(#…)` does not take, so they are dropped.
 */
export function usePatternId(name: string): string {
  return `gp-${name}-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
}

/** An axis-aligned rectangle from its x and y extents (the drawings think in layer faces). */
export function Band({
  x0,
  x1,
  y0,
  y1,
  className,
}: {
  x0: number
  x1: number
  y0: number
  y1: number
  className: string
}) {
  return (
    <rect
      x={Math.min(x0, x1)}
      y={Math.min(y0, y1)}
      width={Math.abs(x1 - x0)}
      height={Math.abs(y1 - y0)}
      className={className}
    />
  )
}
