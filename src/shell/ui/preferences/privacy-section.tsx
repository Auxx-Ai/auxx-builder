/**
 * The Privacy card on Settings › Preferences › General (AN4 / `AN-4`): lets the user toggle
 * anonymous usage and performance diagnostics, explains what is never collected, notes when Global
 * Privacy Control pauses diagnostics, and links to the local Performance panel.
 */
import { useSyncExternalStore } from 'react'
import {
  isGlobalPrivacyControlEnabled,
  readAnalyticsPreference,
  setAnalyticsPreference,
  subscribeAnalyticsPreference,
} from '../../../analytics/preferences'
import { Button } from '../../../ui/components/button'
import { Switch } from '../../../ui/components/switch'
import { openPerformance } from '../performance/performance-request'
import { SettingsCard, SettingsRow } from './preference-row'

const TOGGLE_LABEL = 'Share usage and performance diagnostics'
const TOGGLE_DESCRIPTION =
  'Helps improve reliability and performance using anonymous counts and timings. Project names, file contents, and personal data are never collected.'

/** Privacy settings card for usage and performance diagnostics. */
export function PrivacySection({ close }: { close?: () => void }) {
  const enabled = useSyncExternalStore(
    subscribeAnalyticsPreference,
    readAnalyticsPreference,
    readAnalyticsPreference,
  )
  const gpcActive = isGlobalPrivacyControlEnabled()

  return (
    <SettingsCard title="Privacy" testId="preferences-privacy-card">
      <SettingsRow
        rowId="privacy.analytics"
        testId="preference-row-privacy-analytics"
        label={TOGGLE_LABEL}
        description={TOGGLE_DESCRIPTION}
        control={
          <Switch
            size="sm"
            checked={enabled}
            aria-label={TOGGLE_LABEL}
            data-testid="preference-control-privacy-analytics"
            onCheckedChange={(checked) => setAnalyticsPreference(checked)}
          />
        }
        below={
          <div className="flex flex-col items-start gap-1.5">
            {gpcActive && (
              <p className="text-xs text-muted-foreground" data-testid="privacy-gpc-note">
                Global Privacy Control is active in your browser, so diagnostics are paused.
              </p>
            )}
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto px-0 text-xs text-muted-foreground hover:text-foreground"
              data-testid="privacy-open-performance"
              onClick={() => {
                close?.()
                openPerformance()
              }}
            >
              Open Performance panel
            </Button>
          </div>
        }
      />
    </SettingsCard>
  )
}
