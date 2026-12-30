/**
 * Help's actions every app shares: the Help center, Performance and About (the shared dialogs,
 * hosted with the router). The menu's order is `helpMenuGroups`. Spread at the end of `PDF_ACTION_DEFINITIONS` (`actions.ts`), after Keyboard shortcuts.
 */
import { requestAbout } from '../../shell/about'
import { SHARED_COMMAND_ICONS } from '../../shell/actions/shared-icons'
import { helpCenterAvailable, openHelpCenter } from '../../shell/help-center'
import { HELP_ABOUT_LABEL, HELP_CENTER_LABEL, HELP_PERFORMANCE_LABEL } from '../../shell/help-menu'
import { requestPerformance } from '../../shell/ui/performance/performance-request'
import type { PdfActionDefinition } from './actions'

const COMMAND = ['menu'] as const

export const PDF_HELP_PANEL_ACTIONS: readonly PdfActionDefinition[] = [
  // Help › Help center: the PDF app's articles, in place.
  {
    id: 'help-center',
    menu: 'Help',
    label: HELP_CENTER_LABEL,
    icon: SHARED_COMMAND_ICONS.helpCenter,
    surfaces: COMMAND,
    visible: () => helpCenterAvailable(),
    run: () => openHelpCenter('pdf'),
  },
  // Help › Performance: the shared Performance panel.
  {
    id: 'performance',
    menu: 'Help',
    label: HELP_PERFORMANCE_LABEL,
    icon: SHARED_COMMAND_ICONS.performance,
    surfaces: COMMAND,
    run: () => requestPerformance(),
  },
  // The shared About dialog, hosted with the router (`src/app/about-host.tsx`).
  {
    id: 'about',
    menu: 'Help',
    label: HELP_ABOUT_LABEL,
    surfaces: COMMAND,
    run: () => requestAbout(),
  },
]
