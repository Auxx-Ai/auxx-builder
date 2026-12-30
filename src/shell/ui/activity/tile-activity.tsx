/**
 * Surface B of the activity indicator: while a view draws for the first time (a `view.draw` task of
 * its document and presentation), a 2 px bar over its tile's top edge and a chip ("Drawing objects
 * 40%") over the canvas's corner. Both are placed in the tile (`.workspace-tile`, absolute), over
 * what is there.
 */
import { useMemo } from 'react'
import { ProgressBar } from '../../../ui/components/progress-bar'
import { busyViewsPick, sameBarPick, tileBarPick } from './selections'
import { useActivitySelection } from './use-activity'
import './activity.css'

export function TileActivity({
  documentId,
  viewKey,
}: {
  documentId: string | null | undefined
  /** The tile's presentation id. */
  viewKey: string
}) {
  const current = useActivitySelection(
    (view) => tileBarPick(view, documentId, viewKey),
    sameBarPick,
  )
  if (!current) return null
  const { label, percent } = current
  return (
    <>
      <ProgressBar
        size="thin"
        className="activity-tile-bar"
        data-activity-surface="tile"
        label={label}
        value={current.value}
      />
      <div className="activity-tile-chip" data-activity-chip="" aria-hidden="true">
        {percent ? `${label} ${percent}` : label}
      </div>
    </>
  )
}

/**
 * The presentation ids of `documentId` whose first draw runs now (their tiles are `aria-busy`).
 * Read by the whole workspace layout: it renders again only when a view starts or ends its first
 * draw, never on a progress update (a re-render per slice drew every tile's scene again).
 */
export function useBusyViews(documentId: string | null | undefined): ReadonlySet<string> {
  const key = useActivitySelection((view) => busyViewsPick(view, documentId))
  return useMemo(() => new Set(key ? key.split('\n') : []), [key])
}
