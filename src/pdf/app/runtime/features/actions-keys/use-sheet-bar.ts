/**
 * The sheet bar's commands and host. Moved from `pdf-app.tsx` as it was.
 */
import type { ResolvedAction } from '../../../../../shell/actions/registry'
import type { SheetBarHost } from '../../../../panel/sheet-bar'
import type { SheetBarHeights } from '../../../../panel/sheet-bar/sheet-bar-heights'
import type { PdfSidebarSections } from '../../../../panel/sidebar-sections'
import { useKeptActions, useLatestHandlers } from '../../../pdf-app-support/hooks'
import type { PdfAppFramePreferences } from '../../../preferences'
import { useMemo } from 'react'

/** What it reads of the root's render, by the root's names. */
export interface PdfSheetBarInput {
  updateFrame: (patch: Partial<PdfAppFramePreferences>) => void
  sidebarSections: PdfSidebarSections
  sheetBarHeights: SheetBarHeights
  actions: ResolvedAction<
    | 'File'
    | 'Edit'
    | 'View'
    | 'Document'
    | 'Project'
    | 'Markup'
    | 'Measure'
    | 'Takeoff'
    | 'Tools'
    | 'Help'
  >[]
}

export function usePdfSheetBar(input: PdfSheetBarInput) {
  const { updateFrame, sidebarSections, sheetBarHeights, actions } = input
  // A selection/tool action changing elsewhere must not invalidate every sheet bar. Its
  // navigation still follows genuine changes to disabled reasons, labels and shortcuts.
  const sheetBarCommandState = useKeptActions(
    actions.filter((action) =>
      [
        'set-previous-sheet',
        'set-next-sheet',
        'previous-page',
        'next-page',
        'link-back',
        'go-to-sheet',
        'go-to-page',
      ].includes(action.id),
    ),
  )
  const sheetBarHandlers = useLatestHandlers({
    command: (id) => actions.find((action) => action.id === id),
    openSidebar: () => updateFrame({ leftOpen: true }),
  } satisfies Pick<SheetBarHost, 'command' | 'openSidebar'>)
  const sheetBarHost = useMemo<SheetBarHost>(
    () => ({
      ...sheetBarHandlers,
      commandState: sheetBarCommandState,
      sections: sidebarSections,
      heights: sheetBarHeights,
    }),
    [sheetBarHandlers, sheetBarCommandState, sidebarSections, sheetBarHeights],
  )
  return { sheetBarHost }
}
