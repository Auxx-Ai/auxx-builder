/**
 * A panel floating over its parent, moved by a grip, with a size that follows its content (the
 * builder's Color by legend, and the PDF's overlay legend): the floating surface
 * (`floating/use-floating-surface.ts`) with no flight and no bob. While dragged it moves by
 * `translate`, kept inside the room's margins; on release it snaps to a corner within `snapPx` or
 * stays where it was dropped, settling there, and the caller saves that placement.
 */
import type { CSSProperties, HTMLAttributes, ReactNode } from 'react'
import type { FloatingPlacement } from './floating-panel-placement'
import {
  FLOATING_SURFACE_CLASS,
  type FloatingGripProps,
  useFloatingSurface,
} from './floating/use-floating-surface'
import { cn } from './lib/utils'

/**
 * A panel floating over its parent (positioned), moved by the grip its `children` render with the
 * given props. The room is the parent less `inset` (CSS lengths, so bars over the parent can be
 * kept clear); the panel takes the pointer, the room does not.
 */
export function FloatingPanel({
  placement,
  onPlace,
  inset,
  marginPx = 12,
  snapPx = 24,
  ignoreGrip,
  className,
  style,
  children,
  ...attributes
}: {
  placement: FloatingPlacement
  /** Saves a dropped placement; returns whether it changed. */
  onPlace: (placement: FloatingPlacement) => boolean
  inset?: { top?: string; right?: string; bottom?: string; left?: string }
  marginPx?: number
  snapPx?: number
  /** Whether a press on `target` inside the grip starts no drag (by default, anything interactive). */
  ignoreGrip?: (target: EventTarget) => boolean
  className?: string
  style?: CSSProperties
  children: (grip: FloatingGripProps) => ReactNode
} & Omit<HTMLAttributes<HTMLElement>, 'children' | 'style' | 'className'>) {
  const surface = useFloatingSurface<HTMLElement>({
    placement,
    onPlace,
    size: null,
    marginPx,
    snapPx,
    ...(ignoreGrip ? { ignoreGrip } : {}),
  })
  return (
    <div
      ref={surface.roomRef}
      className="pointer-events-none absolute"
      data-floating-room=""
      style={{
        top: inset?.top ?? 0,
        right: inset?.right ?? 0,
        bottom: inset?.bottom ?? 0,
        left: inset?.left ?? 0,
        zIndex: style?.zIndex,
      }}
    >
      <section
        ref={surface.surfaceRef}
        {...attributes}
        data-corner={placement.corner ?? undefined}
        className={cn(FLOATING_SURFACE_CLASS, className)}
        {...surface.surfaceProps}
        // Its place, and hidden until measured so it never paints at a wrong place first.
        style={{ ...style, ...surface.surfaceProps.style }}
      >
        {children(surface.grip)}
      </section>
    </div>
  )
}
