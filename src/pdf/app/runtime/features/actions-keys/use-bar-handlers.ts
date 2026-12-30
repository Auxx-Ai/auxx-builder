/**
 * The app bar's handlers, lent to the shell. Moved from `pdf-app.tsx` as it was.
 */
import type { SwitchDocumentKind } from '../../../../../shell/ui/app-switcher'
import { pdfAuthorStore } from '../../../../settings'
import type { SheetStore } from '../../../../store/types'
import { useLatestHandlers } from '../../../pdf-app-support/hooks'
import type { Dispatch, SetStateAction } from 'react'

/** What it reads of the root's render, by the root's names. */
export interface PdfBarHandlersInput {
  onSwitchToEstimator: (() => void) | undefined
  setLibraryOpen: Dispatch<SetStateAction<boolean>>
  activeStore: SheetStore | null
  switchToDesign: () => Promise<void>
  leaveForEstimator: (go: () => void) => Promise<void>
}

export function usePdfBarHandlers(input: PdfBarHandlersInput) {
  const { onSwitchToEstimator, setLibraryOpen, activeStore, switchToDesign, leaveForEstimator } =
    input
  // The bar's values are lent to the shell, whose ribbon row renders with each one that changes.
  const barHandlers = useLatestHandlers({
    rename: (name: string) => activeStore?.tab.rename?.(name) ?? null,
    openSettings: () => pdfAuthorStore().openSettings(),
    switchApp: (kind: SwitchDocumentKind) =>
      kind === 'estimate'
        ? onSwitchToEstimator && void leaveForEstimator(onSwitchToEstimator)
        : void switchToDesign(),
    openLibrary: () => setLibraryOpen(true),
  })
  return { barHandlers }
}
