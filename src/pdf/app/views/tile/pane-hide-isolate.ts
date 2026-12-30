/**
 * The page pane's Hide/Isolate and view options: what the tab hides, locks and reveals, its place
 * isolate, header and footers, measurement values, links, Color by and Pattern by.
 */
import { hideIsolateHiding } from '../../../view/hide-isolate'
import { revealedLooks } from '../../../view/hide-isolate-reveal'
import type { PdfPaneProps } from '../../pdf-pane'
import type { PdfTileInput, PdfTileView } from './tile-input'

export function paneHideIsolateProps(tile: PdfTileView, input: PdfTileInput) {
  const { presentation, view, isActive } = tile
  const { hideIsolateViewOf, hideIsolateOf } = input
  return {
    hideIsolate: hideIsolateViewOf(presentation.id, view),
    ...input.hiddenOfPane(presentation.id),
    lockedMarkupIds: input.lockedIdsOf(presentation.id, view),
    hideIsolateFrame: hideIsolateHiding(hideIsolateOf(presentation.id)),
    hideIsolateMenu: isActive ? input.hideIsolateMenu : null,
    revealedMarkups: revealedLooks(
      hideIsolateViewOf(presentation.id, view),
      input.newIdsOf(presentation.id),
    ),
    revealHiddenFrame: input.revealOf(presentation.id),
    ...input.placeIsolatePaneProps(presentation.id, view),
    showHeaderFooters: !input.headerFootersHidden.has(presentation.id),
    hideMeasurementValues: input.valuesHiddenIn.has(presentation.id),
    showLinks: input.linksShownIn.has(presentation.id),
    colorBy: input.colorByOf(presentation.id, view),
    patternBy: input.patternByOf(presentation.id, view),
  } satisfies Partial<PdfPaneProps>
}
