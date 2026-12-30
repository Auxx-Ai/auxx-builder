/**
 * About Auxx Builder: the name, version and copyright, opened from every app's Help menu
 * through `requestAbout` (`src/shell/about.ts`, hosted by `src/app/about-host.tsx`). A development
 * build adds the feature flags (`FEATURE_FLAGS`) with their values and sources; the switches stage
 * their values and Apply and reload reloads the page once with them in its `?flags=` list, as
 * flags are read once per page.
 */
import { useState } from 'react'
import { APP_NAME, APP_VERSION } from '../config/app-info'
import { type FlagChanges, type FlagRow, flagRows, hrefWithFlags, stageFlag } from './about-flags'
import { Button } from './components/button'
import { DialogNav } from './components/dialog-nav'
import { Switch } from './components/switch'
import { EditorDialog, DialogBody } from './editor-dialog-frame'

const SOURCE_LABEL: Record<FlagRow['source'], string> = {
  build: 'build default',
  url: 'from the address',
  window: 'from window.__AUXX_FLAGS__',
  env: 'from AUXX_FLAGS',
  test: 'test override',
}

/**
 * The flags list (development builds): the switches stage their values, so several can be set, and
 * Apply and reload reloads the page once with all of them. Closing the dialog drops what is staged.
 */
function FeatureFlagsSection() {
  const rows = flagRows()
  const [changes, setChanges] = useState<FlagChanges>({})
  const count = Object.keys(changes).length
  return (
    <section aria-label="Feature flags" data-testid="about-feature-flags" className="mt-3">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Feature flags
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Development build. Set the switches, then apply: the page reloads with the flags in its
        address.
      </p>
      <ul className="mt-2 divide-y divide-border">
        {rows.map((row) => {
          const staged = changes[row.name]
          const on = staged ?? row.on
          return (
            <li key={row.name} className="flex items-center justify-between gap-3 py-1.5">
              <div className="min-w-0">
                <div className="truncate font-mono text-xs">{row.name}</div>
                <div className="text-xs text-muted-foreground">
                  {staged === undefined
                    ? SOURCE_LABEL[row.source]
                    : `turns ${staged ? 'on' : 'off'} when applied`}
                </div>
              </div>
              <Switch
                aria-label={`${row.name} ${on ? 'on' : 'off'}`}
                checked={on}
                onCheckedChange={(next) => setChanges(stageFlag(changes, rows, row.name, next))}
              />
            </li>
          )
        })}
      </ul>
      <div className="mt-3 flex items-center justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={count === 0}
          onClick={() => setChanges({})}
          data-testid="about-flags-reset"
        >
          Reset
        </Button>
        <Button
          size="sm"
          disabled={count === 0}
          onClick={() => window.location.assign(hrefWithFlags(window.location.href, changes))}
          data-testid="about-flags-apply"
        >
          {count > 1 ? `Apply ${count} changes and reload` : 'Apply and reload'}
        </Button>
      </div>
    </section>
  )
}

export function AboutDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <EditorDialog open={open} onOpenChange={onOpenChange} size="sm">
      <DialogNav
        title={`About ${APP_NAME}`}
        description={`Version ${APP_VERSION}`}
        crumbs={[{ label: 'About' }]}
      />
      <DialogBody>
        <p className="text-sm">
          {APP_NAME} <span className="text-muted-foreground">v{APP_VERSION}</span>
        </p>
        <p className="text-sm text-muted-foreground">
          © {new Date().getFullYear()} Auxx.Ai, LLC. All rights reserved.
        </p>
        {import.meta.env.DEV && <FeatureFlagsSection />}
      </DialogBody>
    </EditorDialog>
  )
}
