/**
 * The page pane's link props: following a link, opening a sheet in a new tab from a project's
 * Sheets tab and link previews, on the active pane only.
 */
import type { PdfLinkHoverReport } from '../../../interaction/link-hover'
import { projectOfSheetsTab } from '../../../../shell/project-sheets-route'
import type { PdfPaneProps } from '../../pdf-pane'
import type { PdfTileInput, PdfTileView } from './tile-input'

export function paneLinkProps({ documentId, isActive }: PdfTileView, input: PdfTileInput) {
  const { links, linkPreviews } = input
  return {
    ...(isActive
      ? {
          onLinkClick: (markupId: string) => links.follow(documentId, markupId),
          // A project's Sheets tab: ⌘/Ctrl-click or middle-click a link to a sheet opens it in a
          // new tab.
          ...(projectOfSheetsTab(documentId)
            ? {
                onLinkOpen: (markupId: string) => links.follow(documentId, markupId, true),
              }
            : {}),
          onLinkHover: (report: PdfLinkHoverReport | null) =>
            linkPreviews.hover(documentId, report),
        }
      : {}),
  } satisfies Partial<PdfPaneProps>
}
