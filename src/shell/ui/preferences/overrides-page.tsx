/**
 * This device › Overrides: every Preferences row with a value on this device only, each as its row
 * (the chip, the control editing the override) captioned with its page, each keyboard command with
 * keys on this device only as its own line, and **Clear all**, which gives every row the account's
 * value again (signed out, this device's saved value). The sidebar's label counts them
 * (`useOverridesPageEntry`).
 */
import { Laptop } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { Button } from '../../../ui/components/button'
import {
  PREFERENCE_DEFINITIONS,
  PREFERENCE_PAGES,
  type PreferenceStore,
  preferenceStore,
} from '../../preferences'
import { overriddenKeyboardRowIds } from '../../keyboard/editing'
import type { SettingsPageEntry } from '../../settings-pages'
import { usePreferencesSaveTarget } from './account'
import { KeyboardRowView } from './keyboard/keyboard-row'
import { APP_LABELS } from './keyboard/model'
import { useKeyboardData } from './keyboard/use-keyboard'
import { overriddenPreferenceIds, overridesPageLabel } from './overrides'
import { PreferenceRow, SettingsCard } from './preference-row'

/** The page's id among This device's pages. */
export const OVERRIDES_PAGE_ID = 'overrides'

function useOverriddenIds(store: PreferenceStore) {
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  return overriddenPreferenceIds(store)
}

/** The keyboard rows with keys on this device only (each its own line, KB12). */
function useOverriddenKeyboardIds(store: PreferenceStore) {
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  return overriddenKeyboardRowIds(store)
}

/** The sidebar's entry: "Overrides (n)", each overridden keyboard command counted. */
export function useOverridesPageEntry(
  store: PreferenceStore = preferenceStore(),
): SettingsPageEntry {
  const count = useOverriddenIds(store).length + useOverriddenKeyboardIds(store).length
  return { id: OVERRIDES_PAGE_ID, label: overridesPageLabel(count), icon: <Laptop /> }
}

const pageLabel = (id: string) => PREFERENCE_PAGES.find((page) => page.id === id)?.label

export function OverridesSettingsPage({
  close,
  store = preferenceStore(),
}: {
  close: () => void
  store?: PreferenceStore
}) {
  const ids = useOverriddenIds(store)
  const keyboardIds = useOverriddenKeyboardIds(store)
  const signedIn = usePreferencesSaveTarget(store).kind === 'account'
  return (
    <div className="flex flex-col gap-4" data-testid="preferences-overrides-page">
      <p className="text-xs text-muted-foreground">
        {signedIn
          ? 'Preferences that use a different value on this device than in your account.'
          : 'Preferences that use a value on this device only, kept from before you signed out.'}
      </p>
      {ids.length === 0 && keyboardIds.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="preferences-overrides-empty">
          {signedIn
            ? 'None. To give a preference its own value here, choose ⋯ › Use a different value on this device on its row.'
            : 'None. Sign in to give a preference its own value on this device.'}
        </p>
      ) : (
        <>
          {ids.length > 0 && (
            <SettingsCard>
              {ids.map((id) => (
                <PreferenceRow
                  key={id}
                  id={id}
                  caption={pageLabel(PREFERENCE_DEFINITIONS[id].page)}
                  close={close}
                  store={store}
                />
              ))}
            </SettingsCard>
          )}
          {keyboardIds.length > 0 && (
            <KeyboardOverrides store={store} signedIn={signedIn} ids={keyboardIds} />
          )}
          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              data-testid="preferences-overrides-clear-all"
              onClick={() => store.clearOverrides()}
            >
              Clear all
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

/** The keyboard commands with keys on this device only, captioned Keyboard (KB12). */
function KeyboardOverrides({
  store,
  signedIn,
  ids,
}: {
  store: PreferenceStore
  signedIn: boolean
  ids: readonly string[]
}) {
  const data = useKeyboardData(store)
  const rows = data.rows.filter((row) => ids.includes(row.id))
  if (rows.length === 0) return null
  return (
    <SettingsCard title="Keyboard" testId="preferences-overrides-keyboard">
      {rows.map((row) => (
        <KeyboardRowView
          key={row.id}
          data={data}
          row={row}
          signedIn={signedIn}
          caption={`Keyboard · ${row.apps.map((app) => APP_LABELS[app]).join(' & ')}`}
        />
      ))}
    </SettingsCard>
  )
}
