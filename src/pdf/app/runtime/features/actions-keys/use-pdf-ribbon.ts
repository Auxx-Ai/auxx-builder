/**
 * The ribbon (`ribbon-tabs.ts`), PA-6g: the old tool row's docks on its tab row, the contextual
 * tabs while Edit form or a sketch session runs, lent through `AppFrame`. Moved from `pdf-app.tsx`
 * as it was; the docks (JSX) stay in the root.
 */
import type { ResolvedAction, ToolbarItem } from '../../../../../shell/actions/registry'
import type { PdfAppearancePreference } from '../../../../../shell/preferences/registry'
import { lendRibbon } from '../../../../../shell/ui/ribbon/contracts'
import { focusShownCanvas } from '../../../../../shell/ui/ribbon/ribbon-escape'
import { pdfAppearanceSettingsChoice } from '../../../../appearance/appearance-ui'
import type { PdfActionState } from '../../../actions'
import { pdfRibbonSpec } from '../../../ribbon-tabs'
import { type JSX, useMemo } from 'react'

/** What it reads of the root's render, by the root's names. */
export interface PdfRibbonInput {
  fillRuns: boolean
  pdfAppearance: PdfAppearancePreference
  actionState: PdfActionState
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
  toolbarItems: ToolbarItem<string>[]
  ribbonDocks: { start: JSX.Element; end: JSX.Element }
  /** A module constant of `pdf-app.tsx`. */
  PDF_CANVAS: '[data-board-canvas], [data-pdf-page-canvas]'
}

export function usePdfRibbon(input: PdfRibbonInput) {
  const { fillRuns, pdfAppearance, actionState, actions, toolbarItems, ribbonDocks, PDF_CANVAS } =
    input
  const ribbonFormSession = !!actionState.form?.session
  // Fill area is a session for keys and menus, but ignores the tab's tools (ES10), so the tab does
  // not show there.
  const ribbonSketchSession = !!actionState.sketchSession && !fillRuns
  const ribbon = useMemo(
    () => ({
      ...lendRibbon(
        pdfRibbonSpec(ribbonDocks),
        { formSession: ribbonFormSession, sketchSession: ribbonSketchSession },
        { toolbar: toolbarItems, menu: actions },
      ),
      settingsChoice: pdfAppearanceSettingsChoice(pdfAppearance),
      // Escape in the ribbon returns to the canvas: the first shown board or page view canvas (a
      // hidden app's are out of the page, `AppSlot`).
      focusCanvas: () =>
        focusShownCanvas(window.document.querySelectorAll<HTMLElement>(PDF_CANVAS)),
    }),
    [ribbonDocks, ribbonFormSession, ribbonSketchSession, toolbarItems, actions, pdfAppearance],
  )
  return { ribbon }
}
