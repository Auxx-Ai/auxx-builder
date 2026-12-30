/** The Updates card on Settings › Preferences › General, in an app that looks for new versions. */
import { useEffect, useState } from 'react'
import type { NewVersionHost } from '../platform/new-version'
import { usePlatform } from '../platform/platform-context'
import { Switch } from '../ui/components/switch'
import { SettingsCard, SettingsRow } from '../shell/ui/preferences/preference-row'

const LABEL = 'Tell me about new versions'

function Section({ host }: { host: NewVersionHost }) {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  useEffect(() => {
    void host.enabled().then(setEnabled)
  }, [host])
  return (
    <SettingsCard title="Updates" testId="preferences-updates-card">
      <SettingsRow
        rowId="updates.new-version"
        testId="preference-row-new-version"
        label={LABEL}
        description="Asks GitHub once a day for the newest version number. Nothing about you or your drawings is sent, and nothing is installed for you."
        control={
          <Switch
            size="sm"
            checked={enabled ?? true}
            disabled={enabled === null}
            aria-label={LABEL}
            data-testid="preference-control-new-version"
            onCheckedChange={(checked) => {
              setEnabled(checked)
              void host.setEnabled(checked)
            }}
          />
        }
      />
    </SettingsCard>
  )
}

export function NewVersionSection() {
  const { newVersion } = usePlatform()
  return newVersion ? <Section host={newVersion} /> : null
}
