/**
 * The seam for device overrides: what a Preferences row shows of an override, the This device chip
 * just before its control (`device-chip.tsx`) and the ⋯ menu's "Use a different value on this
 * device" (signed in, without an override) or "Use account value" (with one; signed out "Use saved
 * value"), and whether the row's control writes the override (`overridden`, `writePreferenceRow`).
 * Through `setOverride` / `clearOverride` only.
 */
import { Cloud, Laptop } from 'lucide-react'
import { createElement, type ReactNode, useSyncExternalStore } from 'react'
import { type PreferenceId, type PreferenceStore, preferenceStore } from '../../preferences'
import type { RowMenuEntry } from '../../../ui/row-menu'
import { usePreferencesSaveTarget } from './account'
import { DevicePreferenceChip } from './device-chip'
import { deviceOverrideAction, hasPreferenceOverride, startPreferenceOverride } from './overrides'

export interface PreferenceDeviceSlot {
  /** Before the row's control, beside the override dot. */
  chip: ReactNode
  /** The ⋯ menu's entries for this device, first in the menu. */
  menuEntries: readonly RowMenuEntry[]
  /** The row has a value on this device only: its control edits that value. */
  overridden: boolean
}

/** The row's device parts for preference `id`. */
export function usePreferenceDeviceSlot(
  id: PreferenceId,
  store: PreferenceStore = preferenceStore(),
): PreferenceDeviceSlot {
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const signedIn = usePreferencesSaveTarget(store).kind === 'account'
  const overridden = hasPreferenceOverride(store, id)
  const action = deviceOverrideAction(store, id, signedIn)
  const menuEntries: RowMenuEntry[] =
    action === 'start'
      ? [
          {
            label: 'Use a different value on this device',
            icon: createElement(Laptop),
            onSelect: () => startPreferenceOverride(store, id),
          },
        ]
      : action === 'clear'
        ? [
            {
              label: signedIn ? 'Use account value' : 'Use saved value',
              icon: createElement(Cloud),
              onSelect: () => store.clearOverride(id),
            },
          ]
        : []
  return {
    chip: overridden ? createElement(DevicePreferenceChip, { id, store, signedIn }) : null,
    menuEntries,
    overridden,
  }
}
