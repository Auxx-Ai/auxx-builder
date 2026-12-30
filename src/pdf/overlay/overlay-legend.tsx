/**
 * The overlay's legend over a PDF page tile: the general `Legend` (`src/ui/legend.tsx`), read-only
 * (no picking, no selecting), listing what the colors of the overlay on the page in view mean
 * (`overlayLegend`). Shown while an overlay is on and Show legend (`pdfMarkup.overlayLegend`) is
 * checked; its title has no close button, the menu's check turns it off. It floats at the top right
 * until moved (the PDF Navigator's corner is the bottom right); a move is kept for the session,
 * shared by every page tile.
 *
 * `paneOverlayLegend` reads the legend's content from the pane's overlay as the PDF app builds it
 * (a live overlay's or a revision's, `LiveSheetOverlayProps`). Selectors for browser tests:
 * `[data-overlay-legend]` on the panel, `[data-overlay-legend-row]` on each row with its swatch's
 * color in `data-color` ("none" for no one color).
 */
import { usePreference } from '../../shell/preferences/hooks'
import { Legend, type LegendEntry } from '../../ui/legend'
import type { PdfEffectiveAppearance } from '../appearance/appearance'
import {
  type LiveOverlayState,
  type OverlayLegendContent,
  liveOverlayLegendTitle,
  overlayLegend,
} from './live-overlay'
import type { LiveSheetOverlayProps } from './live-overlay-layer'
import { overlayLegendAsShown } from './overlay-appearance'
import type { RevisionOverlayModel } from './revision-overlay'

/** The session key of the overlay legend's place. */
const PLACEMENT_KEY = 'auxx-pdf-overlay-legend-placement'

/**
 * The legend of the overlay `pane` draws on page `pageId`: a revision's words when `revision` is
 * the overlay drawn (its model), else the live overlay's (`live`, its title); null with nothing
 * overlaid on the page.
 */
export function paneOverlayLegend(input: {
  pane: Pick<LiveSheetOverlayProps, 'views' | 'colors' | 'placement'> | null | undefined
  pageId: string | null | undefined
  live: LiveOverlayState
  /** The revision overlay's model when `pane` is the revision overlay, else null. */
  revision: RevisionOverlayModel | null
}): OverlayLegendContent | null {
  const { pane, pageId, live, revision } = input
  if (!pane || !pageId) return null
  const views = pane.views.get(pageId) ?? []
  if (!views.length) return null
  return overlayLegend({
    views,
    colors: pane.colors,
    placement: pane.placement,
    title: revision ? `Overlay: ${revision.button}` : liveOverlayLegendTitle(live, views),
    revision: revision
      ? { shown: revision.shown, overlaid: revision.button, overlaidNewer: revision.overlaidNewer }
      : null,
  })
}

/**
 * The legend over the page tile it is mounted in (a positioned parent): nothing without `legend`
 * or with Show legend off.
 */
export function OverlayLegend(props: {
  legend: OverlayLegendContent | null
  /** The look of the pages under it: the swatches say what they show. Default Original. */
  appearance?: PdfEffectiveAppearance
}) {
  const show = usePreference('pdfMarkup.overlayLegend', 'pdf')
  if (!props.legend || !show) return null
  const legend = overlayLegendAsShown(props.legend, props.appearance ?? 'original')
  const entries: LegendEntry[] = legend.rows.map((row, index) => ({
    key: String(index),
    label: row.label,
    color: row.color,
  }))
  return (
    <Legend
      placementKey={PLACEMENT_KEY}
      defaultCorner="tr"
      // Under the tile's action bar, as the Navigator.
      inset={{ top: 'var(--editor-action-bar-height, 0px)' }}
      aria-label="Overlay legend"
      data-overlay-legend=""
      title={legend.title}
      entries={entries}
      note={legend.note}
      rowAttributes={(entry) => ({
        'data-overlay-legend-row': '',
        'data-color': entry.color ?? 'none',
      })}
    />
  )
}
