import { type ShellSlotsStore, useShownSlotValue } from '../../shell-slots'
import type { KeptAppKind } from '../../app-visibility'
import type { LentRibbon } from './contracts'

/**
 * The shown app's ribbon as it lends it (`ShellValueSlots.ribbon`), following changes: what the
 * shell's ribbon (placed by the frame) draws. Outside the shell the frame reads
 * `AppBarProps.ribbon` directly.
 */
export const useShownRibbon = (
  store: ShellSlotsStore,
  app: KeptAppKind | null,
): LentRibbon | undefined => useShownSlotValue(store, app, 'ribbon')
