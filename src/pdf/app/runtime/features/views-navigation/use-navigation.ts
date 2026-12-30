/**
 * Navigation and the camera's thin hook: `navigationFor` made with this render's values, its
 * commands bound on the command port, and the value chain's link targets kept stable for the fields
 * (`fieldSourceActions`, `[openConditionDialog]` as before). Called where the root declared
 * `zoomTo`; the Comments and Form fields rows and `setPageMode`, which the root declared a little
 * further down, are made here too (they read only values declared above this place).
 */
import { useMemo } from 'react'
import type { ConditionDialogRequest } from '../../../../takeoff/condition-dialog'
import type { PdfAppRuntime } from '../../core'
import { pdfResultsOf } from '../../results'
import { type NavigationInput, navigationFor } from './navigation'

export interface UseNavigationInput extends NavigationInput {
  openConditionDialog: (request: ConditionDialogRequest) => void
}

export function usePdfNavigation(runtime: PdfAppRuntime, input: UseNavigationInput) {
  const { conditionLocateCamera, conditionLocateStep, focusFirstConditionRow } =
    pdfResultsOf(runtime).read<'viewsNavigation'>('viewsNavigation')
  const navigation = navigationFor(runtime, input, { conditionLocateCamera })
  const {
    goToPage,
    locateText,
    locateConditionPage,
    showZonePlace,
    goToZoneById,
    goToListMarkup,
    setPageMode,
  } = navigation
  runtime.commands.bind({
    goToPage,
    locateText,
    locateConditionPage,
    showZonePlace,
    goToZoneById,
    goToListMarkup,
    setPageMode,
  })
  const { openConditionDialog } = input
  /** Where a value chain's links go: Edit condition and the zone. */
  const fieldSourceActions = useMemo(
    () => ({
      editCondition: (typeId: string) => openConditionDialog({ mode: 'edit', typeId }),
      openZone: (zoneId: string) => runtime.commands.goToZoneById(zoneId),
    }),
    // Deps kept as in pdf-app.tsx (`runtime.commands` is stable)
    [openConditionDialog],
  )
  return { ...navigation, fieldSourceActions, conditionLocateStep, focusFirstConditionRow }
}
