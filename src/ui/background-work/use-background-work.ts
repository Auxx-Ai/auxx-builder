import { useSyncExternalStore } from 'react'
import { backgroundWork, type BackgroundWorkSnapshot } from './store'

/** The card's state, for the card, rail icon and pill. */
export const useBackgroundWork = (): BackgroundWorkSnapshot =>
  useSyncExternalStore(backgroundWork.subscribe, backgroundWork.snapshot, backgroundWork.snapshot)

/** The toaster's lift above the card (FLT20); null: the default place. */
export const useBackgroundToastLift = (): number | null =>
  useSyncExternalStore(
    backgroundWork.subscribeToastLift,
    backgroundWork.toastLift,
    backgroundWork.toastLift,
  )
