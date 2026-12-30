/**
 * The box a non-page tile renders in: full size, with room kept at the top for the floating action
 * bar. `marker` is the tile's `data-*` attribute, set to `true` as the bare JSX attribute was.
 */
import type { ReactNode } from 'react'

export type PdfTileMarker =
  | 'data-pdf-drawing-index'
  | 'data-pdf-project-changes-tile'
  | 'data-pdf-issue-impact'
  | 'data-pdf-takeoff-summary'

export function PdfTileShell({
  marker,
  children,
}: {
  marker?: PdfTileMarker
  children: ReactNode
}) {
  return (
    <div
      className="relative box-border h-full w-full pt-(--editor-action-bar-height)"
      {...(marker ? { [marker]: true } : {})}
    >
      {children}
    </div>
  )
}
