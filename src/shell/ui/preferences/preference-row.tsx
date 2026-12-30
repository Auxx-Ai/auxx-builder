/**
 * Settings rows and cards:
 *
 * - `SettingsCard`: one bordered card per group under an uppercase title, as the Inspector's
 *   section titles; its rows divided by a line.
 * - `SettingsRow`: the label (with an optional muted caption and description) on the left, then the
 *   `deviceChip` slot, the override `dot` and the 28 px control, and the ⋯ `menu` at the far right
 *   on hover. Plain value and setter, so This device's pages take it too.
 * - `PreferenceRow`: a registry preference's row: the `OverrideDot` (faint while the default,
 *   filled once changed, ↺ on hover resets it, UP9), the ⋯ menu (Reset to default, Set separately
 *   per app on a linked row; the device's entries first: while the row has a value on this device
 *   only its control edits that value), a linked row captioned *Builder & PDF* and a split one with
 *   a Builder and a PDF control and the join button.
 */
import { Link2, RotateCcw, Split } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { PDF_ONLY } from '../../../config/app-edition'
import { IconButton } from '../../../ui/components/icon-button'
import { OverrideDot } from '../../../ui/components/override-dot'
import { cn } from '../../../ui/lib/utils'
import { RowMenu, type RowMenuEntry } from '../../../ui/row-menu'
import {
  isLinkedPreference,
  PREFERENCE_DEFINITIONS,
  type PreferenceApp,
  type PreferenceId,
  type PreferenceStore,
  preferenceStore,
} from '../../preferences'
import { usePreferenceState } from '../../preferences/hooks'
import { usePreferenceDeviceSlot } from './device-slot'
import {
  PREFERENCE_CONTROLS_BELOW,
  PreferenceActionControl,
  PreferenceControl,
} from './preference-controls'
import { isPreferenceChanged, isPreferenceRow, type PreferenceRowInfo } from './model'
import { writePreferenceRow } from './overrides'
import './preference-row.css'

const APP_LABELS: Record<PreferenceApp, string> = {
  builder: 'Builder',
  pdf: 'PDF',
  estimator: 'Estimator',
}

/** A group's card (UP7). */
export function SettingsCard({
  title,
  action,
  children,
  testId,
}: {
  title?: string
  /** Beside the title, at its end (the Double-click card's Reset, DCA10). */
  action?: ReactNode
  children: ReactNode
  testId?: string
}) {
  return (
    <section className="flex flex-col gap-1.5" data-testid={testId}>
      {title && (
        <div className="flex items-center justify-between gap-2 px-1">
          <h3 className="text-xs font-medium tracking-wide text-primary-600 uppercase">{title}</h3>
          {action}
        </div>
      )}
      <div className="flex flex-col divide-y rounded-xl border">{children}</div>
    </section>
  )
}

/** One row of a settings card (UP7); see the file's comment. */
export function SettingsRow({
  label,
  caption,
  description,
  dot,
  deviceChip,
  control,
  menu,
  below,
  flash = false,
  rowId,
  testId,
}: {
  label: ReactNode
  /** Muted, under the label: *Builder & PDF* on a linked row. */
  caption?: ReactNode
  description?: ReactNode
  /** The override dot (UP9). */
  dot?: ReactNode
  /** The This device chip (UP11), just before the control. */
  deviceChip?: ReactNode
  control?: ReactNode
  /** The ⋯ menu (a `RowMenu`), shown on hover; its place is kept so controls line up. */
  menu?: ReactNode
  /** Full width under the label: a split row's per-app controls, a list editor. */
  below?: ReactNode
  /** The search chose this row: it scrolls into view and flashes once (UP5). */
  flash?: boolean
  /** `data-preference-row`, for the search's flash and tests. */
  rowId?: string
  testId?: string
}) {
  const labelId = useId()
  const ref = useRef<HTMLDivElement>(null)
  const [flashing, setFlashing] = useState(false)
  useEffect(() => {
    if (!flash) return
    ref.current?.scrollIntoView?.({ block: 'center' })
    setFlashing(true)
    const timer = window.setTimeout(() => setFlashing(false), 1200)
    return () => window.clearTimeout(timer)
  }, [flash])
  return (
    <div
      ref={ref}
      role="group"
      aria-labelledby={labelId}
      data-preference-row={rowId}
      data-flashing={flashing || undefined}
      data-testid={testId}
      className={cn(
        'group/tree-row flex flex-col gap-1.5 px-3 py-2 transition-colors duration-700',
        flashing && 'bg-info/15 duration-150',
      )}
    >
      <div className="settings-row-line flex min-h-7 items-center gap-2">
        <div className="settings-row-text min-w-0 flex-1">
          <div id={labelId} className="text-sm font-medium">
            {label}
          </div>
          {caption && <div className="text-xs text-muted-foreground">{caption}</div>}
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        {deviceChip}
        {dot && <span className="flex shrink-0 items-center">{dot}</span>}
        {control && (
          <div className="settings-row-control flex shrink-0 items-center">{control}</div>
        )}
        <div className="settings-row-menu flex w-6 shrink-0 justify-end">{menu}</div>
      </div>
      {below}
    </div>
  )
}

/** A page's row: a registry preference's (`PreferenceRow`) or an action row's (Signatures). */
export function PreferencesPageRow({
  row,
  caption,
  flash,
  close,
}: {
  row: PreferenceRowInfo
  caption?: ReactNode
  flash?: boolean
  close: () => void
}) {
  if (isPreferenceRow(row))
    return <PreferenceRow id={row.id} caption={caption} flash={flash} close={close} />
  return (
    <SettingsRow
      rowId={row.id}
      label={row.label}
      description={row.description}
      control={<PreferenceActionControl id={row.id} close={close} />}
      flash={flash}
    />
  )
}

/** A registry preference's row; see the file's comment. */
export function PreferenceRow({
  id,
  flash,
  close,
  caption: ownCaption,
  store = preferenceStore(),
}: {
  id: PreferenceId
  flash?: boolean
  /** Closes the settings dialog (lent controls opening the app's dialogs). */
  close: () => void
  /** In place of the linked row's *Builder & PDF* (the Snap modes rows name their app). */
  caption?: ReactNode
  store?: PreferenceStore
}) {
  const definition = PREFERENCE_DEFINITIONS[id]
  const builder = usePreferenceState(id, 'builder', store)
  const pdf = usePreferenceState(id, 'pdf', store)
  const device = usePreferenceDeviceSlot(id, store)
  const linked = isLinkedPreference(definition)
  const split = linked && builder.split
  const changed = isPreferenceChanged(store, id)
  const label = definition.label
  const reset = () => store.reset(id)
  const entries: RowMenuEntry[] = [
    ...device.menuEntries,
    {
      label: 'Reset to default',
      icon: <RotateCcw />,
      reason: changed ? undefined : 'Already the default',
      onSelect: reset,
    },
    ...(linked && !split
      ? [
          {
            label: 'Set separately per app',
            icon: <Split />,
            // A split row's override would hold one app's value only (UP11): clear it first.
            reason: device.overridden ? 'Uses a value on this device' : undefined,
            onSelect: () => store.split(id),
          },
        ]
      : []),
  ]
  // A one-app row's own app (the PDF rows of a mixed page are told apart by their caption).
  const onlyApp = definition.apps === 'all' ? undefined : PDF_ONLY ? 'pdf' : definition.apps[0]
  const control = (app: PreferenceApp | undefined, state: typeof builder) => (
    <PreferenceControl
      id={id}
      label={app && split ? `${label}, ${APP_LABELS[app]}` : label}
      app={app}
      value={state.value}
      onChange={(value) => writePreferenceRow(store, id, value as never, split ? app : undefined)}
      close={close}
    />
  )
  const below = split ? (
    <div className="flex flex-col gap-1 pl-3" data-testid={`preference-split-${id}`}>
      {(['builder', 'pdf'] as const).map((app) => (
        <div key={app} className="flex min-h-7 items-center gap-2">
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">{APP_LABELS[app]}</span>
          {control(app, app === 'builder' ? builder : pdf)}
          <span className="w-6 shrink-0" />
        </div>
      ))}
    </div>
  ) : PREFERENCE_CONTROLS_BELOW.has(id) ? (
    control(onlyApp, builder)
  ) : undefined
  return (
    <SettingsRow
      rowId={id}
      testId={`preference-row-${id}`}
      label={label}
      caption={ownCaption ?? (linked && !split ? 'Builder & PDF' : undefined)}
      description={definition.description}
      flash={flash}
      deviceChip={device.chip}
      dot={
        <OverrideDot
          state={changed ? 'all' : 'none'}
          label={label}
          from="default"
          tooltip={changed ? 'Changed. Click to reset to the default.' : 'Default'}
          onReset={reset}
        />
      }
      control={
        split ? (
          <IconButton
            size="icon-xs"
            label={`Use one ${label} for both apps`}
            tooltip="Join: both apps take the Builder’s value"
            data-testid={`preference-join-${id}`}
            onClick={() => store.join(id)}
          >
            <Link2 />
          </IconButton>
        ) : PREFERENCE_CONTROLS_BELOW.has(id) ? undefined : (
          control(onlyApp, onlyApp === 'pdf' ? pdf : builder)
        )
      }
      menu={<RowMenu label={`${label} actions`} entries={entries} />}
      below={below}
    />
  )
}
