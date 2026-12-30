/**
 * The page pane's props: composed from one builder per feature group, each taking the tile and what
 * it reads and returning its own keys. The groups' keys are disjoint (a test checks it), so their
 * order in the spread does not matter. A fresh object per render, as the root's inline JSX props
 * were; nothing is memoized here.
 */
import { paneContextMenuProps } from './pane-context-menu'
import { paneCoreProps } from './pane-core'
import { paneFormProps } from './pane-forms'
import { paneHideIsolateProps } from './pane-hide-isolate'
import { paneInspectProps } from './pane-inspect'
import { paneLinkProps } from './pane-links'
import { paneOverlayProps } from './pane-overlays'
import { paneProjectProps } from './pane-project'
import { paneRulerProps } from './pane-rulers'
import { paneSelectionProps } from './pane-selection'
import { paneToolProps } from './pane-tools'
import type { PdfTileInput, PdfTileView } from './tile-input'

/** The builders, one per feature group; each owns its keys. */
export const PDF_PANE_PROP_BUILDERS = [
  paneCoreProps,
  paneInspectProps,
  paneToolProps,
  paneRulerProps,
  paneContextMenuProps,
  paneOverlayProps,
  paneProjectProps,
  paneFormProps,
  paneHideIsolateProps,
  paneSelectionProps,
  paneLinkProps,
] as const

export function pdfPaneProps(tile: PdfTileView, input: PdfTileInput) {
  return {
    ...paneCoreProps(tile, input),
    ...paneInspectProps(tile, input),
    ...paneToolProps(tile, input),
    ...paneRulerProps(tile, input),
    ...paneContextMenuProps(tile, input),
    ...paneOverlayProps(tile, input),
    ...paneProjectProps(tile, input),
    ...paneFormProps(tile, input),
    ...paneHideIsolateProps(tile, input),
    ...paneSelectionProps(tile, input),
    ...paneLinkProps(tile, input),
  }
}
